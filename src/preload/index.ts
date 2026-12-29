import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type {
  FirmwareStatus,
  MidiStatus,
  Mp8Api,
  Mp8Panel,
  ReceivedDump,
  SendProgress
} from '../shared/api'

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, payload: T): void => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: Mp8Api = {
  midi: {
    status: () => ipcRenderer.invoke('midi:status'),
    select: (input, output) => ipcRenderer.invoke('midi:select', input, output),
    sendCurrent: (bytes, slot) => ipcRenderer.invoke('midi:sendCurrent', bytes, slot),
    writeAll: (bytes, label, slots) => ipcRenderer.invoke('midi:writeAll', bytes, label, slots),
    remote: (action) => ipcRenderer.invoke('midi:remote', action),
    readSetups: (slots) => ipcRenderer.invoke('midi:readSetups', slots),
    requestDump: (kind) => ipcRenderer.invoke('midi:requestDump', kind),
    onPanel: (cb) => subscribe<Mp8Panel>('midi:panel', cb),
    playNote: (note, velocity) => ipcRenderer.invoke('midi:playNote', note, velocity),
    onStatus: (cb) => subscribe<MidiStatus>('midi:status', cb),
    onDump: (cb) => subscribe<ReceivedDump>('midi:dump', cb),
    onProgress: (cb) => subscribe<SendProgress>('midi:progress', cb),
    onActivity: (cb) => subscribe<number[]>('midi:activity', cb)
  },
  songs: {
    load: () => ipcRenderer.invoke('songs:load'),
    save: (json) => ipcRenderer.invoke('songs:save', json)
  },
  library: {
    dir: () => ipcRenderer.invoke('library:dir'),
    list: () => ipcRenderer.invoke('library:list'),
    read: (file) => ipcRenderer.invoke('library:read', file),
    save: (baseName, bytes) => ipcRenderer.invoke('library:save', baseName, bytes),
    reveal: (file) => ipcRenderer.invoke('library:reveal', file)
  },
  firmware: {
    status: () => ipcRenderer.invoke('firmware:status'),
    download: () => ipcRenderer.invoke('firmware:download'),
    choose: () => ipcRenderer.invoke('firmware:choose'),
    identify: () => ipcRenderer.invoke('firmware:identify'),
    flash: (id, options) => ipcRenderer.invoke('firmware:flash', id, options),
    restart: (update) => ipcRenderer.invoke('firmware:restart', update),
    restoreSettings: (file) => ipcRenderer.invoke('firmware:restoreSettings', file),
    dismiss: () => ipcRenderer.invoke('firmware:dismiss'),
    onStatus: (cb) => subscribe<FirmwareStatus>('firmware:status', cb)
  },
  agent: {
    onRequest: (handler) => {
      const listener = async (
        _e: IpcRendererEvent,
        id: number,
        command: string,
        input: unknown
      ): Promise<void> => ipcRenderer.send('agent:reply', id, await handler(command, input))
      ipcRenderer.on('agent:request', listener)
      ipcRenderer.send('agent:ready')
      return () => ipcRenderer.removeListener('agent:request', listener)
    }
  }
}

if (process.contextIsolated) contextBridge.exposeInMainWorld('mp8', api)
else (window as unknown as { mp8: Mp8Api }).mp8 = api
