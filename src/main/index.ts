import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { join } from 'path'
import { readFile, writeFile } from 'fs/promises'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { MidiService } from './midi'
import { Library } from './library'
import { getName, isMp8Dump, parseDump } from '../shared/mp8/sysex'

const midi = new MidiService()
const library = new Library(join(app.getPath('documents'), 'MP8 Editor', 'dumps'))
const settingsFile = join(app.getPath('userData'), 'midi-ports.json')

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

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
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
  mainWindow.on('ready-to-show', () => mainWindow?.show())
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
  ipcMain.handle('midi:select', async (_e, input: string | null, output: string | null) => {
    await writeFile(settingsFile, JSON.stringify({ input, output }))
    return midi.select(input, output)
  })
  ipcMain.handle('midi:send', (_e, bytes: Uint8Array) => {
    // Only well-formed MP8 setup dumps may be sent; this keeps the app from ever transmitting
    // arbitrary SysEx to the instrument.
    parseDump(bytes)
    midi.send(bytes)
  })
  ipcMain.handle('library:dir', () => library.dir)
  ipcMain.handle('library:list', () => library.list())
  ipcMain.handle('library:read', (_e, file: string) => library.read(file))
  ipcMain.handle('library:save', (_e, baseName: string, bytes: Uint8Array) => {
    parseDump(bytes)
    return library.save(baseName, bytes)
  })
  ipcMain.handle('library:reveal', (_e, file: string) => shell.showItemInFolder(library.pathOf(file)))

  midi.on('status', (s) => broadcast('midi:status', s))
  midi.on('activity', (m) => broadcast('midi:activity', m))
  midi.on('sysex', async (bytes) => {
    if (!isMp8Dump(bytes)) return
    try {
      const dump = parseDump(bytes)
      const base =
        dump.kind === 'all' ? 'DumpAll' : `DumpCurrent_${getName(dump.records[0]) || 'unnamed'}`
      const entry = await library.save(base, bytes)
      broadcast('midi:dump', { entry, bytes })
    } catch (e) {
      // Keep even a broken capture for inspection.
      await library.save('INVALID', bytes).catch(() => undefined)
      console.error('Received an invalid MP8 dump', e)
    }
  })
}

app.whenReady().then(async () => {
  electronApp.setAppUserModelId('com.local.mp8editor')
  app.on('browser-window-created', (_, window) => optimizer.watchWindowShortcuts(window))
  await library.init()
  registerIpc()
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
