/** Finds out what the MP8 is doing, restarts it, stores settings and setups, and operates it. */
import type { Mp8Firmware, Mp8Panel, Mp8Screen, RemoteAction } from '../../shared/api'
import {
  CURRENT_SLOT,
  EDIT_BUFFER,
  FEATURES,
  FOOT_SWITCH,
  MIDI_CHANNEL,
  PANEL_MODE,
  SETTINGS,
  SETTINGS_SIZE,
  VERSION
} from '../../shared/mp8/memory'
import { BUTTONS, DISPLAY, LAMPS, LAMPS_SIZE, readDisplay, readLamps } from '../../shared/mp8/panel'
import { PEDAL_OFFSETS, pedalRole } from '../../shared/mp8/pedal'
import { NAME_LENGTH, NAME_OFFSET, RECORD_SIZE, slotLabel } from '../../shared/mp8/sysex'
import type { MemoryReader, ReaderPort } from '../memoryReader'
import { parseAnswer } from './answers'
import { FINISH, QUERY, realClock, type Clock } from './player'
import {
  REPORTS_ON,
  buttonRequest,
  chooseRequest,
  pedalRequest,
  restartRequest,
  storeSettingsRequest,
  storeSetupRequest
} from './requests'

export interface ControlPort extends ReaderPort {
  getStatus(): { connected: boolean }
  reopen(): void
}

const MARK = 'MP8E'
const UPDATER_ANSWER_MS = 1_500
/** Restarting takes the MP8 a few seconds, and Windows a few more to find it again. */
const RESTART_MS = 45_000
const STORE_MS = 15_000
/** The MP8 ignores presses within 300 ms and takes a press for a hold after 1 s (pedal.s). */
const TAP_MS = 120
const HOLD_MS = 1_300
const BETWEEN_PRESSES_MS = 350

export class Mp8Control {
  constructor(
    private readonly midi: ControlPort,
    private readonly reader: Pick<MemoryReader, 'read' | 'readSetups' | 'isBusy' | 'whileBusy'>,
    private readonly clock: Clock = realClock
  ) {}

  async identify(): Promise<Mp8Firmware> {
    if (!this.midi.getStatus().connected) return SILENT
    const running = await this.running()
    if (running) return running
    return (await this.updaterAnswers()) ? { ...SILENT, mode: 'updater' } : SILENT
  }

  /** Null if the MP8 doesn't run the editor's own firmware right now. */
  async running(): Promise<Mp8Firmware | null> {
    try {
      const text = String.fromCharCode(...(await this.reader.read(VERSION, 16))).trim()
      const features = await this.reader.read(FEATURES, MARK.length + 1)
      const level = levelOf(features)
      return {
        mode: 'running',
        version: /^V\d[ -~]*$/.test(text) ? text : null,
        automatic: level >= 1,
        remote: level >= 2,
        reports: level >= 3,
        pedalRoles: level >= 4
      }
    } catch {
      return null
    }
  }

  readSettings(): Promise<Uint8Array> {
    return this.reader.read(SETTINGS, SETTINGS_SIZE)
  }

  /** Only sends the request; the MP8 is gone right after. `from` is where it is now. */
  async sendRestart(from: Mp8Firmware, update: boolean): Promise<void> {
    if (this.midi.isBusy() || this.reader.isBusy())
      throw new Error('Another transfer is still running')
    if (from.mode === 'updater') await this.midi.sendRaw(FINISH)
    else if (from.automatic) await this.midi.sendRaw(Uint8Array.from(restartRequest(update)))
    else throw new Error("This MP8 can't restart by itself. Switch it off and on")
    // A moment for the message to arrive before anyone closes the port.
    await this.clock.sleep(300)
  }

  /** Restarts and waits until the MP8 is back. */
  async restart(update: boolean): Promise<Mp8Firmware> {
    const from = await this.identify()
    if (update && from.mode === 'updater') return from
    await this.sendRestart(from, update)
    const back = await this.waitFor(async () => {
      const now = await this.identify()
      return now.mode === (update ? 'updater' : 'running') ? now : null
    }, RESTART_MS)
    if (!back) throw new Error('The MP8 did not come back after the restart. Switch it off and on')
    return back
  }

  /** Stores the settings, checks them, and restarts the MP8 so that it uses them. */
  async storeSettings(settings: Uint8Array): Promise<void> {
    const mp8 = await this.identify()
    if (!mp8.automatic) throw new Error('This needs the MP8 Editor firmware, Editor 4 or later')
    if (this.midi.isBusy() || this.reader.isBusy())
      throw new Error('Another transfer is still running')
    await this.midi.sendRaw(Uint8Array.from(storeSettingsRequest(settings)))
    const stored = await this.waitFor(async () => {
      const now = await this.readSettings().catch(() => null)
      return now && Buffer.from(now).equals(settings) ? now : null
    }, STORE_MS)
    if (!stored) throw new Error('The MP8 did not store the settings. Try again')
    await this.restart(false)
  }

  /** Stores these setups one by one and reads each back. Only for an MP8 with `remote`. */
  storeSetups(setups: { slot: number; record: Uint8Array }[]): Promise<void> {
    if (this.midi.isBusy() || this.reader.isBusy())
      throw new Error('Another transfer is still running')
    return this.reader.whileBusy(async () => {
      for (const { slot, record } of setups) {
        await this.midi.sendRaw(Uint8Array.from(storeSetupRequest(slot, record)))
        // The MP8 only answers again when it is done.
        const stored = await this.waitFor(
          async () => {
            const [now] = await this.reader.readSetups([slot]).catch(() => [])
            return now && Buffer.from(now).equals(record) ? now : null
          },
          STORE_MS,
          false
        )
        if (!stored)
          throw new Error(`The MP8 did not store ${slotLabel(slot)}. Read it back, then try again`)
      }
    })
  }

  /** The MP8 plays notes on this channel like its own keys. 0 = channel 1. */
  async channel(): Promise<number> {
    return (await this.reader.read(MIDI_CHANNEL, 1))[0] & 0x0f
  }

  /** Asks the MP8 to tell when it goes to another setup. Only with `reports`. */
  async startReports(): Promise<void> {
    await this.midi.sendRaw(Uint8Array.from(REPORTS_ON))
  }

  /** Its display and lamps. */
  async screen(): Promise<Mp8Screen> {
    const display = readDisplay(await this.reader.read(DISPLAY, 32))
    const { on, blinking } = readLamps(await this.reader.read(LAMPS, LAMPS_SIZE))
    return { display, lit: on, blinking }
  }

  /** What the MP8 plays now. */
  async panel(): Promise<Mp8Panel> {
    const [bank, number, variation] = await this.reader.read(CURRENT_SLOT, 3)
    const [mode] = await this.reader.read(PANEL_MODE, 1)
    const [foot] = await this.reader.read(FOOT_SWITCH, 1)
    const own = await this.reader.read(FEATURES, MARK.length + 1)
    const roles = levelOf(own) >= 4
    // The two bytes of the setup being played; the rest of the record doesn't matter here.
    const record = new Uint8Array(RECORD_SIZE)
    record.set(await this.reader.read(EDIT_BUFFER + PEDAL_OFFSETS[0], 2), PEDAL_OFFSETS[0])
    const role = roles && mode ? pedalRole(record) : null
    const name = await this.reader.read(EDIT_BUFFER + NAME_OFFSET, NAME_LENGTH)
    return {
      slot: bank * 32 + number * 4 + variation,
      name: String.fromCharCode(...name).trim(),
      mode: mode ? 'setup' : 'sound',
      pedalSteps: role === null ? foot === 1 : role !== 'own'
    }
  }

  /** Does what a person would do on the MP8, then looks what it plays. */
  async remote(action: RemoteAction): Promise<Mp8Panel> {
    if (action.do !== 'look') {
      const mp8 = await this.running()
      const [able, since] = action.do === 'button' ? [mp8?.reports, 6] : [mp8?.remote, 5]
      if (!able) throw new Error(`This needs the MP8 Editor firmware, Editor ${since} or later`)
      if (this.midi.isBusy() || this.reader.isBusy())
        throw new Error('Another transfer is still running')
    }
    if (action.do === 'choose') await this.midi.sendRaw(Uint8Array.from(chooseRequest(action.slot)))
    if (action.do === 'pedal') {
      await this.press(pedalRequest, action.press === 'hold' ? HOLD_MS : TAP_MS)
      await this.clock.sleep(BETWEEN_PRESSES_MS)
    }
    if (action.do === 'button') {
      const code = BUTTONS[action.button]
      if (code === undefined) throw new Error(`The MP8 has no button "${action.button}"`)
      await this.press((down) => buttonRequest(code, down), action.holdMs ?? TAP_MS)
      // The display follows a moment later.
      await this.clock.sleep(150)
    }
    return this.panel()
  }

  /** Never leaves it down. */
  private async press(request: (down: boolean) => number[], ms: number): Promise<void> {
    const down = Uint8Array.from(request(true))
    const up = Uint8Array.from(request(false))
    await this.midi.sendRaw(down)
    try {
      await this.clock.sleep(ms)
    } finally {
      await this.midi.sendRaw(up)
    }
  }

  /** Asks again and again; `reopen` opens the ports anew in between, as a restart can leave dead ones. */
  async waitFor<T>(
    ask: () => Promise<T | null>,
    timeoutMs: number,
    reopen = true
  ): Promise<T | null> {
    const end = this.clock.now() + timeoutMs
    for (let i = 1; ; i++) {
      const answer = await ask()
      if (answer || this.clock.now() >= end) return answer
      if (reopen && i % 3 === 0) this.midi.reopen()
      await this.clock.sleep(1_000)
    }
  }

  private async updaterAnswers(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined
    let listener = (_m: Uint8Array): void => undefined
    try {
      const answer = new Promise<boolean>((resolve) => {
        listener = (m) => {
          if (parseAnswer(m) === 'ok') resolve(true)
        }
        this.midi.on('sysex', listener)
        timer = setTimeout(resolve, UPDATER_ANSWER_MS, false)
      })
      // A running MP8 ignores this.
      await this.midi.sendRaw(QUERY)
      return await answer
    } catch {
      return false
    } finally {
      clearTimeout(timer)
      this.midi.off('sysex', listener)
    }
  }
}

/** What the firmware can do, see FEATURES. 0: not the editor's own. */
const levelOf = (features: Uint8Array): number =>
  String.fromCharCode(...features.subarray(0, MARK.length)) === MARK ? features[MARK.length] : 0

const SILENT: Mp8Firmware = {
  mode: 'silent',
  version: null,
  automatic: false,
  remote: false,
  reports: false,
  pedalRoles: false
}
