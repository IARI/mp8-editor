import { app, BrowserWindow, dialog, ipcMain, screen, shell } from 'electron'
import { join } from 'path'
import { readFile, rename, writeFile } from 'fs/promises'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { MidiService } from './midi'
import { Library } from './library'
import { FirmwareService } from './firmware/service'
import { MemoryReader } from './memoryReader'
import { MidiLog } from './midiLog'
import { startAgentServer } from './agent'
import { loadWindowState, keepWindowState } from './windowState'
import type {
  FirmwareId,
  FlashOptions,
  LibraryEntry,
  MidiStatus,
  RemoteAction
} from '../shared/api'
import { getName, isMp8Dump, parseDump } from '../shared/mp8/sysex'
import { checkSongsFile } from '../shared/mp8/songs'

const midi = new MidiService()
const midiLog = new MidiLog()
const reader = new MemoryReader(midi)
// Dev aid: MP8_DATA_DIR=<dir> runs against another data folder than Documents/MP8 Editor. Drafts
// and settings move there too, so a test instance can't touch the real ones.
if (is.dev && process.env['MP8_DATA_DIR'])
  app.setPath('userData', join(process.env['MP8_DATA_DIR'], 'userData'))
const dataDir =
  (is.dev && process.env['MP8_DATA_DIR']) || join(app.getPath('documents'), 'MP8 Editor')
const library = new Library(join(dataDir, 'dumps'))
const firmware = new FirmwareService(join(dataDir, 'firmware'), midi, reader)
const songsFile = join(dataDir, 'songs.json')
const settingsFile = join(app.getPath('userData'), 'midi-ports.json')
const windowFile = join(app.getPath('userData'), 'window.json')

let mainWindow: BrowserWindow | null = null

function broadcast(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload)
}

async function loadPortSettings(): Promise<{ input: string | null; output: string | null }> {
  try {
    return JSON.parse(await readFile(settingsFile, 'utf8'))
  } catch {
    return { input: null, output: null }
  }
}

async function selectPorts(input: string | null, output: string | null): Promise<MidiStatus> {
  await writeFile(settingsFile, JSON.stringify({ input, output }))
  return midi.select(input, output)
}

function createWindow(): void {
  const last = loadWindowState(
    windowFile,
    screen.getAllDisplays().map((d) => d.workArea)
  )
  mainWindow = new BrowserWindow({
    width: 1600,
    height: 960,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#14161a',
    title: 'MP8 Editor',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })
  keepWindowState(mainWindow, windowFile, last)
  mainWindow.on('ready-to-show', () => {
    if (last?.maximized) mainWindow?.maximize()
    mainWindow?.show()
  })
  // Dev aid: MP8_SCREENSHOT=<path.png> captures the window a few seconds after loading.
  const shot = process.env['MP8_SCREENSHOT']
  if (is.dev && shot)
    mainWindow.webContents.once('did-finish-load', () =>
      setTimeout(async () => {
        const image = await mainWindow?.webContents.capturePage()
        if (image) await writeFile(shot, image.toPNG())
      }, 3000)
    )
  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })
  if (is.dev && process.env['ELECTRON_RENDERER_URL'])
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  else mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
}

function registerIpc(): void {
  ipcMain.handle('midi:status', () => midi.getStatus())
  ipcMain.handle('midi:select', (_e, input: string | null, output: string | null) =>
    selectPorts(input, output)
  )
  ipcMain.handle('midi:sendCurrent', async (_e, bytes: Uint8Array, slot?: number | null) => {
    // Only well-formed MP8 setup dumps may be sent; this keeps the app from ever transmitting
    // arbitrary SysEx to the instrument.
    const dump = parseDump(bytes)
    if (dump.kind !== 'current') throw new Error('Only a Dump Current can be sent here')
    const inSlot = slot == null ? null : firmware.playSetup(slot, dump.records[0])
    await midi.send(inSlot ?? bytes, `Edit buffer: ${getName(dump.records[0])}`, 'current')
  })
  ipcMain.handle('midi:writeAll', async (_e, bytes: Uint8Array, label: string, slots: number[]) => {
    const dump = parseDump(bytes)
    if (dump.kind !== 'all') throw new Error('writeAll needs a 256-setup Dump All')
    if (midi.isBusy() || reader.isBusy()) throw new Error('Another transfer is still running')
    if (!midi.getStatus().output) throw new Error('The MP8 output port is not open')
    // Keep the exact image before it goes out, so every write is reproducible.
    const entry = await library.save(`WRITE_DumpAll_${label}`, bytes)
    const startedAt = Date.now()
    const setups = slots.map((slot) => ({ slot, record: dump.records[slot] }))
    const single = await firmware.storeSetups(setups)
    if (!single) await midi.send(bytes, `Writing 256 setups (${label})`)
    return { file: entry.file, ms: Date.now() - startedAt, single }
  })
  ipcMain.handle('midi:remote', (_e, action: RemoteAction) => firmware.remote(action))
  ipcMain.handle('midi:playNote', (_e, note: number, velocity: number) =>
    firmware.playNote(note, velocity)
  )
  firmware.on('panel', (p) => broadcast('midi:panel', p))
  ipcMain.handle('midi:readSetups', (_e, slots: number[]) => reader.readSetups(slots))
  ipcMain.handle('midi:requestDump', async (_e, kind: 'current' | 'all') =>
    receiveDump(await reader.readDump(kind))
  )
  ipcMain.handle('songs:load', async () => {
    try {
      return await readFile(songsFile, 'utf8')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw e
    }
  })
  let saving: Promise<void> = Promise.resolve()
  ipcMain.handle('songs:save', (_e, json: string) => {
    checkSongsFile(JSON.parse(json))
    // One at a time, and via a temporary file, so an interrupted save can't damage the old one.
    const save = async (): Promise<void> => {
      await writeFile(`${songsFile}.tmp`, json)
      await rename(`${songsFile}.tmp`, songsFile)
    }
    saving = saving.then(save, save)
    return saving
  })
  ipcMain.handle('firmware:status', () => firmware.getStatus())
  ipcMain.handle('firmware:download', () => firmware.download())
  ipcMain.handle('firmware:choose', async () => {
    const options: Electron.OpenDialogOptions = {
      title: 'MP8 firmware file',
      filters: [{ name: 'MP8 firmware (MIDI file or ZIP)', extensions: ['mid', 'zip'] }],
      properties: ['openFile']
    }
    const { filePaths } = mainWindow
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options)
    return filePaths[0] ? firmware.addFile(filePaths[0]) : null
  })
  ipcMain.handle('firmware:identify', () => firmware.identify())
  ipcMain.handle('firmware:flash', (_e, id: FirmwareId, options?: FlashOptions) =>
    firmware.flash(id, options)
  )
  ipcMain.handle('firmware:restart', (_e, update: boolean) => firmware.restart(update))
  ipcMain.handle('firmware:restoreSettings', (_e, file: string) => firmware.restoreSettings(file))
  ipcMain.handle('firmware:dismiss', () => firmware.dismiss())
  firmware.on('status', (s) => broadcast('firmware:status', s))
  ipcMain.handle('library:dir', () => library.dir)
  ipcMain.handle('library:list', () => library.list())
  ipcMain.handle('library:read', (_e, file: string) => library.read(file))
  ipcMain.handle('library:save', (_e, baseName: string, bytes: Uint8Array) => {
    parseDump(bytes)
    return library.save(baseName, bytes)
  })
  ipcMain.handle('library:reveal', (_e, file: string) =>
    shell.showItemInFolder(library.pathOf(file))
  )

  let connected = false
  midi.on('status', (s) => {
    broadcast('midi:status', s)
    if (s.connected === connected) return
    connected = s.connected
    void firmware.noticeMp8(connected)
  })
  midi.on('activity', (m) => {
    midiLog.add('in', m)
    broadcast('midi:activity', m)
  })
  midi.on('sent', (bytes, label) => midiLog.add('out', bytes, label ? { text: label } : undefined))
  midi.on('progress', (p) => broadcast('midi:progress', p))
  midi.on('sysex', (bytes) => {
    if (isMp8Dump(bytes)) receiveDump(bytes).catch(() => undefined)
    else midiLog.add('in', bytes)
  })

  async function receiveDump(bytes: Uint8Array): Promise<LibraryEntry> {
    try {
      const dump = parseDump(bytes)
      const base =
        dump.kind === 'all'
          ? 'DumpAll'
          : dump.kind === 'sounds'
            ? 'DumpAllSound'
            : `DumpCurrent_${getName(dump.records[0]) || 'unnamed'}`
      const entry = await library.save(base, bytes)
      midiLog.add('in', bytes, { text: `Received ${base}`, file: entry.file })
      broadcast('midi:dump', { entry, bytes })
      return entry
    } catch (e) {
      // Keep even a broken capture for inspection.
      await library.save('INVALID', bytes).catch(() => undefined)
      midiLog.add('in', bytes, { text: `Invalid MP8 dump: ${(e as Error).message}` })
      console.error('Received an invalid MP8 dump', e)
      throw e
    }
  }
}

app.whenReady().then(async () => {
  electronApp.setAppUserModelId('com.local.mp8editor')
  app.on('browser-window-created', (_, window) => optimizer.watchWindowShortcuts(window))
  await library.init()
  // Before MIDI starts: a transfer from before a restart may still need the port.
  await firmware.start()
  registerIpc()
  startAgentServer({
    midi,
    firmware,
    log: midiLog,
    library,
    dataDir,
    window: () => mainWindow,
    selectPorts
  })
  const ports = await loadPortSettings()
  midi.start(ports.input, ports.output)
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  midi.stop()
  if (process.platform !== 'darwin') app.quit()
})
