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

/** The editor's own firmware, Kawai's original, or a file the user picked. */
export type FirmwareId = 'editor' | 'kawai' | 'file'

/** What the MP8 shows when it is switched on with STORE held, read from the firmware itself. */
export interface FirmwareDisplay {
  /** Both lines, 16 characters each. */
  lines: [string, string]
  /** The version some MP8s with other hardware show instead. */
  otherVersion: string | null
  /** Same version as Kawai's 2.15, so the display can't tell the two apart. */
  sameAsKawai: boolean
}

export interface FirmwareInfo {
  id: FirmwareId
  title: string
  about: string
  /** What is different from Kawai's 2.15, where known, and the release of ours that brought it. */
  changes: { title: string; about: string; since: number }[]
  /** Built from Kawai's update file, so it can't be sent without that. */
  needsOriginal: boolean
  /** Null if it isn't known (yet). */
  display: FirmwareDisplay | null
}

/** One firmware transfer. The flasher process writes it to a file; the editor follows that. */
export interface FirmwareJob {
  id: string
  firmware: FirmwareId
  /** Which firmware is sent, for display. */
  label: string
  display: FirmwareDisplay | null
  pid: number
  phase: 'sending' | 'done' | 'error'
  sent: number
  /** The MP8 has to confirm every message. */
  checked: boolean
  /** Packets that arrived damaged and were sent again. */
  resent: number
  total: number
  startedAt: number
  updatedAt: number
  durationMs: number
  /** The editor restarted the MP8 into update mode itself and restarts it again at the end. */
  automatic: boolean
  /** The user's system settings are part of what is sent. */
  settings: boolean
  /** After the transfer: whether the MP8 is back. */
  after?: FirmwareCheck
  error?: string
  /** It failed because the MP8 never answered; nothing was erased. */
  unanswered?: boolean
}

/** `waiting`: not back yet. `silent`: it can't be asked, so the user has to look at its display. */
export interface FirmwareCheck {
  state: 'waiting' | 'running' | 'silent'
  version?: string | null
  /** The version is the one that was sent. */
  asExpected?: boolean
  /** The system settings are the ones that were sent. Null if none were sent. */
  settingsKept?: boolean | null
}

/** What the connected MP8 is doing. */
export interface Mp8Firmware {
  /**
   * running: normally, with the editor's own firmware. updater: waits for a firmware.
   * silent: no answer, so Kawai's firmware, an old one of ours, or switched off.
   */
  mode: 'running' | 'updater' | 'silent'
  version: string | null
  /** It can restart into update mode and store settings by itself. */
  automatic: boolean
  /** It stores single setups, and the PC can choose setups and press the foot switch. */
  remote: boolean
  /**
   * It reports setup changes made on its panel or with the pedal (see midi.onPanel), and plays a
   * setup that is not stored without leaving its slot.
   */
  reports: boolean
  /** Setups can decide for themselves what the foot switch does. */
  pedalRoles: boolean
}

/** What the MP8 is playing. */
export interface Mp8Panel {
  slot: number
  /** Of the setup being played, including unsaved changes. */
  name: string
  /** In SOUND mode, `slot` is the setup that the SETUP button goes back to. */
  mode: 'setup' | 'sound'
  /** The pedal changes the setup now, by the setup's own choice or that of SYSTEM > Foot SW. */
  pedalSteps: boolean
}

/** What can be seen on the MP8. */
export interface Mp8Screen {
  /** 16 characters each. */
  display: [string, string]
  /** Lamps that are on, and those that blink. */
  lit: string[]
  blinking: string[]
}

export type RemoteAction =
  | { do: 'look' }
  /** Goes to a stored setup, like the buttons on the panel. */
  | { do: 'choose'; slot: number }
  /** `hold` goes back one part. */
  | { do: 'pedal'; press: 'tap' | 'hold' }
  /** Presses a button of the panel (names in shared/mp8/panel.ts); from Editor 6 on. */
  | { do: 'button'; button: string; holdMs?: number }

/** System settings read from the MP8. */
export interface SettingsBackup {
  file: string
  /** When the MP8 last had these settings. */
  time: number
}

export interface FirmwareStatus {
  /** As of the last look, see `identify`. */
  mp8: Mp8Firmware | null
  /** Newest first. The newest are put into the next firmware that is sent. */
  settings: SettingsBackup[]

  /** Kawai's update file is there and genuine. */
  hasOriginal: boolean
  /** What can be sent. `file` is only there once the user has picked one. */
  firmwares: FirmwareInfo[]
  /** Running or last transfer, until dismissed. */
  job: FirmwareJob | null
}

export interface FlashOptions {
  /** Send without waiting for the MP8's answers. */
  unchecked?: boolean
  /** Put the newest saved system settings into the firmware (default). */
  keepSettings?: boolean
}

export interface WriteResult {
  /** Library file holding the exact image that was sent. */
  file: string
  ms: number
  /** Only these setups were sent, and each was read back. Otherwise all 256 were sent. */
  single: boolean
}

export interface Mp8Api {
  midi: {
    status(): Promise<MidiStatus>
    select(input: string | null, output: string | null): Promise<MidiStatus>
    /**
     * Sends a Dump Current to the edit buffer. Newer sends replace queued older ones. With a slot
     * and firmware with `reports`, the MP8 plays it in that slot, as if it was stored there;
     * otherwise it goes to SOUND mode, where the pedal only leads back to the stored setup.
     */
    sendCurrent(bytes: Uint8Array, slot?: number | null): Promise<void>
    /**
     * Saves the image (a Dump All) to the library, then stores it. If only a few `slots` changed
     * and the MP8 can store single setups, only those are sent; otherwise all 256.
     */
    writeAll(bytes: Uint8Array, label: string, slots: number[]): Promise<WriteResult>
    /**
     * Reads single stored setups directly from the MP8, about 0.2 s each. Needs the editor's own
     * firmware (V2.15Y or later); fails after about 2 s if there is no answer.
     */
    readSetups(slots: number[]): Promise<Uint8Array[]>
    /**
     * Reads the edit buffer (0.3 s) or all setups (about 45 s). The result is handled like a dump
     * started on the panel: saved, and passed to onDump. Same requirements as readSetups.
     */
    requestDump(kind: 'current' | 'all'): Promise<LibraryEntry>
    /** Operates the MP8 from here (editor firmware, Editor 5 or later). Returns what it plays then. */
    remote(action: RemoteAction): Promise<Mp8Panel>
    /**
     * The MP8 now plays another setup, or went to or from SOUND mode: by its buttons, the pedal or
     * a remote action. Only from firmware with `reports` (Editor 6 or later).
     */
    onPanel(cb: (p: Mp8Panel) => void): () => void
    /** Plays a note on the MP8 with whatever it is set to. Velocity 0 ends the note. */
    playNote(note: number, velocity: number): Promise<void>
    onStatus(cb: (s: MidiStatus) => void): () => void
    onDump(cb: (d: ReceivedDump) => void): () => void
    onProgress(cb: (p: SendProgress) => void): () => void
    /** Fires for every non-SysEx message (notes, CC) so the UI can show activity. */
    onActivity(cb: (message: number[]) => void): () => void
  }
  /** Songs live in a file next to the dumps; the MP8 can't store them. */
  songs: {
    /** Raw JSON, or null when there is no file yet. */
    load(): Promise<string | null>
    save(json: string): Promise<void>
  }
  library: {
    dir(): Promise<string>
    list(): Promise<LibraryEntry[]>
    read(file: string): Promise<Uint8Array>
    save(baseName: string, bytes: Uint8Array): Promise<LibraryEntry>
    reveal(file: string): Promise<void>
  }
  firmware: {
    status(): Promise<FirmwareStatus>
    /** Gets Kawai's update file from Kawai's website. */
    download(): Promise<void>
    /** Lets the user pick a firmware file. Returns what it turned out to be, null if cancelled. */
    choose(): Promise<FirmwareId | null>
    /** Asks the MP8 what it is doing. If it runs our firmware, its system settings are saved. */
    identify(): Promise<Mp8Firmware>
    /**
     * Starts the transfer. An MP8 that can't go into update mode by itself must already be there.
     */
    flash(id: FirmwareId, options?: FlashOptions): Promise<void>
    /** Restarts the MP8. Resolves once it is back. */
    restart(update: boolean): Promise<Mp8Firmware>
    /** Stores these settings on the MP8 and restarts it. */
    restoreSettings(file: string): Promise<void>
    dismiss(): Promise<void>
    onStatus(cb: (s: FirmwareStatus) => void): () => void
  }
  agent: {
    /** Registers the handler for commands that agents send to the running editor. */
    onRequest(handler: (command: string, input: unknown) => Promise<AgentReply>): () => void
  }
}
