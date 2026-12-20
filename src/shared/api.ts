/** Contract between the Electron main process and the renderer (exposed as window.mp8). */

export interface MidiStatus {
  inputs: string[]
  outputs: string[]
  input: string | null
  output: string | null
  connected: boolean
  error: string | null
}

export interface LibraryEntry {
  file: string
  kind: 'current' | 'all'
  size: number
  mtime: number
  /** Setup name for a Dump Current, undefined for a Dump All. */
  name?: string
}

export interface ReceivedDump {
  entry: LibraryEntry
  bytes: Uint8Array
}

export interface Mp8Api {
  midi: {
    status(): Promise<MidiStatus>
    select(input: string | null, output: string | null): Promise<MidiStatus>
    send(bytes: Uint8Array): Promise<void>
    onStatus(cb: (s: MidiStatus) => void): () => void
    onDump(cb: (d: ReceivedDump) => void): () => void
    /** Fires for every non-SysEx message (notes, CC) so the UI can show activity. */
    onActivity(cb: (message: number[]) => void): () => void
  }
  library: {
    dir(): Promise<string>
    list(): Promise<LibraryEntry[]>
    read(file: string): Promise<Uint8Array>
    save(baseName: string, bytes: Uint8Array): Promise<LibraryEntry>
    reveal(file: string): Promise<void>
  }
}
