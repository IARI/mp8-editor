import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { EventEmitter } from 'node:events'
import { mkdir, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { powerSaveBlocker } from 'electron'
import type {
  FirmwareCheck,
  FirmwareId,
  FirmwareInfo,
  FirmwareJob,
  FirmwareStatus,
  FlashOptions,
  Mp8Firmware,
  Mp8Panel,
  Mp8Screen,
  RemoteAction,
  SettingsBackup
} from '../../shared/api'
import type { MemoryReader } from '../memoryReader'
import type { MidiService } from '../midi'
import {
  applyPatches,
  extract,
  FLASH_BASE,
  IMAGE_SIZE,
  ORIGINAL_SHA256,
  readDisplay,
  rebuild,
  sha256,
  verify,
  withSettings
} from './codec'
import { Mp8Control } from './control'
import { isReport, playSetupRequest } from './requests'
import { SETTINGS, SETTINGS_SIZE } from '../../shared/mp8/memory'
import type { FlasherArgs } from './flasher'
import { PATCHES } from './patches'
import { readFromZip } from './zip'

/** Kawai's own download. The firmware is copyrighted, so the editor doesn't ship it. */
const KAWAI_ZIP = 'https://www2.kawai.co.jp/download_demo/product/ep/system/mp8/MP8_V215.zip'
const SILENT: Mp8Firmware = {
  mode: 'silent',
  version: null,
  automatic: false,
  remote: false,
  reports: false,
  pedalRoles: false
}
/** Up to this many setups are faster one by one than all 256 at once. */
const MAX_SINGLE = 6
const POLL_MS = 500
/** How long the flasher may be silent before the transfer counts as broken off. */
const SILENT_POLLS = 20
/** How long the MP8 may take to restart into update mode. */
const UPDATE_MODE_MS = 60_000
/** After a transfer: how long to look for the MP8 when it restarts itself, or the user does it. */
const BACK_MS = 60_000
const BACK_BY_USER_MS = 15 * 60_000
const SETTINGS_FILE = /^settings-.*\.bin$/

/** Ready to send. */
interface Firmware {
  bytes: Uint8Array
  info: FirmwareInfo
}

const KAWAI: FirmwareInfo = {
  id: 'kawai',
  title: 'Kawai 2.15 (original)',
  about: "Kawai's latest official firmware. Use this to go back.",
  changes: [],
  needsOriginal: true,
  display: null
}
const EDITOR: FirmwareInfo = {
  id: 'editor',
  title: 'MP8 Editor firmware',
  about: 'Kawai 2.15 with the additions made for this editor.',
  changes: PATCHES.map(({ title, about, since }) => ({ title, about, since })),
  needsOriginal: true,
  display: null
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Builds firmware files from Kawai's original and runs the flasher process. */
export class FirmwareService extends EventEmitter<{
  status: [FirmwareStatus]
  panel: [Mp8Panel]
}> {
  private readonly originalFile: string
  private readonly jobFile: string
  private readonly ready = new Map<FirmwareId, Firmware>()
  private job: FirmwareJob | null = null
  private timer: NodeJS.Timeout | null = null
  private silent = 0
  private blocker: number | null = null
  private mp8: Mp8Firmware | null = null
  private settings: SettingsBackup[] = []
  /** Something is asking or restarting the MP8. */
  private working = false
  /** Channel on which the MP8 plays notes like its own keys. */
  private channel = 0
  private reports = 0
  private readonly control: Mp8Control

  constructor(
    private readonly dir: string,
    private readonly midi: MidiService,
    reader: MemoryReader
  ) {
    super()
    this.control = new Mp8Control(midi, reader)
    midi.on('sysex', (m) => {
      if (isReport(m)) void this.onReport()
    })
    this.originalFile = join(dir, 'MP8_PG215.mid')
    this.jobFile = join(dir, 'flash-job.json')
  }

  /** Call before the MIDI service opens the port: a transfer may still be running. */
  async start(): Promise<void> {
    await mkdir(this.dir, { recursive: true })
    const original = await readFile(this.originalFile).catch(() => null)
    if (original && sha256(original) === ORIGINAL_SHA256) this.build(new Uint8Array(original))
    await this.listSettings()
    this.job = await this.readJob()
    if (this.isActive()) await this.follow()
    else if (this.job?.after?.state === 'waiting') void this.lookForMp8(this.job)
  }

  getStatus(): FirmwareStatus {
    return {
      hasOriginal: this.ready.has('kawai'),
      firmwares: [
        this.ready.get('editor')?.info ?? EDITOR,
        this.ready.get('kawai')?.info ?? KAWAI,
        ...(this.ready.has('file') ? [this.ready.get('file')!.info] : [])
      ],
      job: this.job,
      mp8: this.mp8,
      settings: this.settings
    }
  }

  isActive(): boolean {
    return this.job?.phase === 'sending'
  }

  /**
   * Takes a firmware file: an update (.mid, or a .zip with one), or a raw image under development.
   * Kawai's original is recognized and kept, as the other firmwares are built from it.
   */
  async addFile(path: string): Promise<FirmwareId> {
    return this.add(await readFile(path), basename(path))
  }

  async download(): Promise<void> {
    const response = await fetch(KAWAI_ZIP, { signal: AbortSignal.timeout(120_000) })
    if (!response.ok) throw new Error(`Kawai's server answered ${response.status}`)
    const id = await this.add(Buffer.from(await response.arrayBuffer()), basename(KAWAI_ZIP))
    if (id !== 'kawai') throw new Error("Kawai's server sent a different file than expected")
  }

  private async add(data: Buffer, name: string): Promise<FirmwareId> {
    let bytes: Uint8Array = new Uint8Array(
      data.subarray(0, 2).toString() === 'PK' ? readFromZip(data, /\.mid$/i, 4e6) : data
    )
    if (sha256(bytes) === ORIGINAL_SHA256) {
      await writeFile(this.originalFile, bytes)
      this.build(bytes)
      this.publish()
      return 'kawai'
    }
    if (bytes.length === IMAGE_SIZE) {
      const original = this.ready.get('kawai')
      if (!original) throw new Error("A raw image also needs Kawai's original update file")
      bytes = rebuild(original.bytes, bytes)
    }
    const display = readDisplay(verify(bytes))
    this.ready.set('file', {
      bytes,
      info: {
        id: 'file',
        title: name,
        about: 'Your own file.',
        changes: [],
        needsOriginal: false,
        display
      }
    })
    this.publish()
    return 'file'
  }

  private build(original: Uint8Array): void {
    const image = extract(original)
    const own = applyPatches(image, PATCHES)
    this.ready.set('kawai', { bytes: original, info: { ...KAWAI, display: readDisplay(image) } })
    this.ready.set('editor', {
      bytes: rebuild(original, own),
      info: { ...EDITOR, display: readDisplay(own) }
    })
  }

  /** One at a time. */
  private async exclusive<T>(what: () => Promise<T>): Promise<T> {
    if (this.isActive()) throw new Error('A firmware transfer is running')
    if (this.working) throw new Error('The editor is still busy with the MP8')
    this.working = true
    try {
      return await what()
    } finally {
      this.working = false
      this.publish()
    }
  }

  identify(): Promise<Mp8Firmware> {
    return this.exclusive(() => this.look())
  }

  /** The MP8 was plugged in or switched on, or is gone: finds out quietly what it can do. */
  async noticeMp8(connected: boolean): Promise<void> {
    if (this.isActive() || this.working) return
    this.mp8 = null
    this.publish()
    if (!connected) return
    const mp8 = await this.control.running()
    if (!mp8 || this.mp8 || this.isActive()) return
    this.mp8 = mp8
    this.publish()
    await this.listen()
  }

  /** Lets the MP8 tell what happens on its panel, if it can. It forgets this when it restarts. */
  private async listen(): Promise<void> {
    if (this.mp8?.mode !== 'running') return
    try {
      this.channel = await this.control.channel()
      if (this.mp8.reports) await this.control.startReports()
    } catch {
      /* it is gone again; the next look notices */
    }
  }

  /** The MP8 said that it went to another setup. */
  private async onReport(): Promise<void> {
    const mine = ++this.reports
    try {
      const panel = await this.control.panel()
      // Another report came meanwhile: only the last one counts.
      if (mine === this.reports) this.emit('panel', panel)
    } catch {
      /* it is gone again */
    }
  }

  /** Stores only these setups. Returns false if all 256 have to be sent instead. */
  async storeSetups(setups: { slot: number; record: Uint8Array }[]): Promise<boolean> {
    if (setups.length > MAX_SINGLE || !(await this.control.running())?.remote) return false
    await this.exclusive(() => this.control.storeSetups(setups))
    return true
  }

  /** Velocity 0 ends the note. */
  async playNote(note: number, velocity: number): Promise<void> {
    if (![note, velocity].every((v) => Number.isInteger(v) && v >= 0 && v <= 127))
      throw new Error('Not a note')
    await this.midi.sendRaw(Uint8Array.of(0x90 | this.channel, note, velocity))
  }

  /** The message that plays a setup in its slot, or null if this MP8 can't do that. */
  playSetup(slot: number, record: Uint8Array): Uint8Array | null {
    if (this.mp8?.mode !== 'running' || !this.mp8.reports) return null
    return Uint8Array.from(playSetupRequest(slot, record))
  }

  screen(): Promise<Mp8Screen> {
    return this.control.screen()
  }

  remote(action: RemoteAction): Promise<Mp8Panel> {
    return this.exclusive(() => this.control.remote(action))
  }

  private async look(): Promise<Mp8Firmware> {
    this.mp8 = await this.control.identify()
    if (this.mp8.mode === 'running') await this.saveSettings(await this.control.readSettings())
    this.publish()
    await this.listen()
    return this.mp8
  }

  restart(update: boolean): Promise<Mp8Firmware> {
    return this.exclusive(async () => {
      this.mp8 = await this.control.restart(update)
      await this.listen()
      return this.mp8
    })
  }

  restoreSettings(file: string): Promise<void> {
    return this.exclusive(async () => {
      if (!this.settings.some((s) => s.file === file)) throw new Error(`No settings file ${file}`)
      const wanted = new Uint8Array(await readFile(join(this.dir, file)))
      await this.look() // saves the present ones
      await this.control.storeSettings(wanted)
      await this.look()
    })
  }

  private async listSettings(): Promise<void> {
    const files = (await readdir(this.dir)).filter((f) => SETTINGS_FILE.test(f))
    const all = await Promise.all(
      files.map(async (file) => ({ file, time: (await stat(join(this.dir, file))).mtimeMs }))
    )
    this.settings = all.sort((a, b) => b.time - a.time)
  }

  /** Keeps every different set once; its file time says when the MP8 last had it. */
  private async saveSettings(settings: Uint8Array): Promise<void> {
    const now = new Date()
    for (const { file } of this.settings)
      if ((await readFile(join(this.dir, file))).equals(settings)) {
        await utimes(join(this.dir, file), now, now)
        return this.listSettings()
      }
    const file = `settings-${now.toISOString().replace(/[:.]/g, '-')}.bin`
    await writeFile(join(this.dir, file), settings)
    return this.listSettings()
  }

  /**
   * Starts the transfer. An MP8 that can restart into update mode is taken there and back; any
   * other must already wait in update mode.
   */
  flash(id: FirmwareId, options: FlashOptions = {}): Promise<void> {
    return this.exclusive(() => this.startFlash(id, options))
  }

  private async startFlash(
    id: FirmwareId,
    { unchecked = false, keepSettings = true }: FlashOptions
  ): Promise<void> {
    const firmware = this.ready.get(id)
    if (!firmware)
      throw new Error(
        id === 'file' ? 'No firmware file chosen' : "Kawai's original update file is missing"
      )
    const { info } = firmware
    const mp8 = unchecked ? null : await this.look()
    if (mp8?.mode === 'running' && !mp8.automatic)
      throw new Error(
        `The MP8 runs ${mp8.version}, which can't go into update mode by itself. Switch it off, hold buttons 6, 7 and 8 of the upper row while switching it on, and start again`
      )
    const automatic = !!mp8?.automatic
    const saved = keepSettings ? this.settings[0] : undefined
    const kept = saved
      ? withSettings(firmware.bytes, new Uint8Array(await readFile(join(this.dir, saved.file))))
      : null
    const bytes = kept ?? firmware.bytes
    verify(bytes)
    // The flasher reads this copy, so changing the user's own file can't disturb the transfer.
    const file = join(this.dir, 'sending.mid')
    await writeFile(file, bytes)

    const script = join(__dirname, 'firmwareFlasher.js')
    if (!existsSync(script)) throw new Error('Restart the editor first: a part of it is missing')
    const { input, output } = this.midi.getStatus()
    if (!output || (!input && !unchecked)) throw new Error('The MP8 is not connected')
    const args: FlasherArgs = {
      id: randomUUID(),
      firmware: id,
      label: info.title,
      display: info.display,
      file,
      sha256: sha256(bytes),
      output,
      input: unchecked ? null : input,
      jobFile: this.jobFile,
      waitMs: automatic ? UPDATE_MODE_MS : 0,
      settings: !!kept
    }
    if (automatic) await this.control.sendRestart(mp8!, true)
    await rm(this.jobFile, { force: true })
    const now = Date.now()
    this.job = {
      id: args.id,
      firmware: id,
      label: args.label,
      display: args.display,
      pid: 0,
      phase: 'sending',
      sent: 0,
      checked: !unchecked,
      resent: 0,
      total: 0,
      startedAt: now,
      updatedAt: now,
      durationMs: 0,
      automatic,
      settings: !!kept
    }
    try {
      await this.follow()
      const child = spawn(process.execPath, [script, JSON.stringify(args)], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
      })
      child.on('error', (e) => this.end(`Could not start the transfer: ${e.message}`))
      child.unref()
    } catch (e) {
      this.end((e as Error).message)
      throw e
    }
  }

  /** Forgets a finished transfer. */
  async dismiss(): Promise<void> {
    if (this.isActive()) return
    this.job = null
    await rm(this.jobFile, { force: true })
    this.publish()
  }

  private async readJob(): Promise<FirmwareJob | null> {
    try {
      return JSON.parse(await readFile(this.jobFile, 'utf8'))
    } catch {
      return null // missing, or just being written
    }
  }

  private async follow(): Promise<void> {
    await this.midi.hold()
    this.silent = 0
    this.blocker = powerSaveBlocker.start('prevent-app-suspension')
    this.publish()
    const poll = async (): Promise<void> => {
      if (!this.isActive()) return
      const read = await this.readJob()
      if (!this.isActive()) return
      const news = read?.id === this.job?.id ? read : null
      const fresh = !!news && (news.phase !== 'sending' || news.updatedAt !== this.job?.updatedAt)
      if (news && fresh) {
        this.silent = 0
        this.job = news
        if (news.phase === 'sending') this.publish()
        else return this.end()
      } else if (++this.silent >= SILENT_POLLS && !(this.job?.pid && alive(this.job.pid))) {
        return this.end('the sending process stopped unexpectedly')
      }
      this.timer = setTimeout(poll, POLL_MS)
    }
    this.timer = setTimeout(poll, POLL_MS)
  }

  private end(error?: string): void {
    if (this.timer) clearTimeout(this.timer)
    if (this.blocker !== null) powerSaveBlocker.stop(this.blocker)
    this.blocker = null
    if (error && this.job) {
      this.job = { ...this.job, phase: 'error', error }
      void writeFile(this.jobFile, JSON.stringify(this.job)).catch(() => undefined)
    }
    this.midi.release()
    if (this.job?.phase === 'done') void this.lookForMp8(this.job)
    this.publish()
  }

  /** After a transfer: waits for the MP8 to come back and checks what it runs. */
  private async lookForMp8(job: FirmwareJob): Promise<void> {
    const current = (): boolean => this.job?.id === job.id
    const set = async (after: FirmwareCheck): Promise<void> => {
      if (!current()) return
      this.job = { ...this.job!, after }
      this.publish()
      await writeFile(this.jobFile, JSON.stringify(this.job)).catch(() => undefined)
    }
    // Kawai's firmware doesn't answer.
    if (job.firmware === 'kawai') return set({ state: 'silent' })
    await set({ state: 'waiting' })
    const end = job.updatedAt + (job.automatic ? BACK_MS : BACK_BY_USER_MS)
    const mp8 = await this.control.waitFor(
      async () => (current() ? await this.control.running() : SILENT),
      Math.max(0, end - Date.now()),
      job.automatic
    )
    if (!current()) return
    if (mp8?.mode !== 'running') return set({ state: 'silent' })
    this.mp8 = mp8
    await this.listen()
    let settingsKept: boolean | null = null
    if (job.settings) {
      const sent = extract(new Uint8Array(await readFile(join(this.dir, 'sending.mid'))))
      const at = SETTINGS - FLASH_BASE
      const now = await this.control.readSettings().catch(() => null)
      settingsKept = !!now && Buffer.from(now).equals(sent.subarray(at, at + SETTINGS_SIZE))
    }
    await set({
      state: 'running',
      version: mp8.version,
      asExpected: mp8.version === job.display?.lines[1].trim(),
      settingsKept
    })
  }

  private publish(): void {
    this.emit('status', this.getStatus())
  }
}
