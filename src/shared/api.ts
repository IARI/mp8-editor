/** Contract between the Electron main process and the renderer (exposed as window.mp8). */
import type { AgentReply } from './agent'
import type { DumpKind } from './mp8/sysex'

export interface MidiStatus {
  inputs: string[]
  outputs: string[]
  input: string | null
  output: string | null
  connected: boolean
  error: string | null
}

/** `mp8` = received from the instrument, `app` = written by this app (snapshots, writes). */
export type DumpSource = 'mp8' | 'app'

export interface LibraryEntry {
  file: string
  kind: DumpKind
  source: DumpSource
  size: number
  mtime: number
  /** Header channel byte. */
  channel: number
  /** Setup name for a Dump Current. */
  name?: string
}

export interface ReceivedDump {
  entry: LibraryEntry
  bytes: Uint8Array
}

/** Progress of an outgoing SysEx transfer, pushed by the main process. */
export interface SendProgress {
  id: number
  kind: DumpKind
  label: string
  total: number
  /** Estimated bytes on the wire so far (MIDI speed is fixed, so this is accurate). */
  sent: number
  startedAt: number
  etaMs: number
  phase: 'queued' | 'sending' | 'done' | 'error'
  error?: string
}

export interface WriteResult {
  /** Library file holding the exact image that was sent. */
  file: string
  ms: number
}

export interface Mp8Api {
  midi: {
    status(): Promise<MidiStatus>
    select(input: string | null, output: string | null): Promise<MidiStatus>
    /** Sends a Dump Current to the edit buffer. Newer sends replace queued older ones. */
    sendCurrent(bytes: Uint8Array): Promise<void>
    /** Saves the image to the library, then sends the Dump All (writes all 256 slots). */
    writeAll(bytes: Uint8Array, label: string): Promise<WriteResult>
    onStatus(cb: (s: MidiStatus) => void): () => void
    onDump(cb: (d: ReceivedDump) => void): () => void
    onProgress(cb: (p: SendProgress) => void): () => void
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
  agent: {
    /** Registers the handler for commands that agents send to the running editor. */
    onRequest(handler: (command: string, input: unknown) => Promise<AgentReply>): () => void
  }
}
