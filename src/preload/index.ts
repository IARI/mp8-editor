import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { MidiStatus, Mp8Api, ReceivedDump } from '../shared/api'

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, payload: T): void => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: Mp8Api = {
  midi: {
    status: () => ipcRenderer.invoke('midi:status'),
    select: (input, output) => ipcRenderer.invoke('midi:select', input, output),
    send: (bytes) => ipcRenderer.invoke('midi:send', bytes),
    onStatus: (cb) => subscribe<MidiStatus>('midi:status', cb),
    onDump: (cb) => subscribe<ReceivedDump>('midi:dump', cb),
    onActivity: (cb) => subscribe<number[]>('midi:activity', cb)
  },
  library: {
    dir: () => ipcRenderer.invoke('library:dir'),
    list: () => ipcRenderer.invoke('library:list'),
    read: (file) => ipcRenderer.invoke('library:read', file),
    save: (baseName, bytes) => ipcRenderer.invoke('library:save', baseName, bytes),
    reveal: (file) => ipcRenderer.invoke('library:reveal', file)
  }
}

if (process.contextIsolated) contextBridge.exposeInMainWorld('mp8', api)
else (window as unknown as { mp8: Mp8Api }).mp8 = api
