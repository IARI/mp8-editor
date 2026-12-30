import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { RECORD_SIZE, getName, parseDump, setName } from '@shared/mp8/sysex'
import { pedalTarget } from '@shared/mp8/pedal'
import type { LibraryEntry, Mp8Firmware, Mp8Panel, RemoteAction } from '@shared/api'
import { useMidiStatus } from '../queries'
import { useFirmware } from './firmware'
import { useFollow } from './follow'
import { useNotes } from './notes'
import { useSession } from './session'
import { useSongs } from './songs'
import { useUi } from './ui'

const VOL = 100
const entry: LibraryEntry = {
  file: 'x.syx',
  kind: 'all',
  source: 'mp8',
  size: 110599,
  mtime: 1,
  channel: 0
}
const makeStored = (): Uint8Array[] =>
  Array.from({ length: 256 }, (_, i) => {
    const r = new Uint8Array(RECORD_SIZE).fill(127)
    setName(r, i % 32 >= 16 ? `${(i % 4) + 1}CH MIDImaster` : `Setup ${i}`)
    r[VOL] = 1
    return r
  })
const EDITOR_6: Mp8Firmware = {
  mode: 'running',
  version: 'V2.15 Editor 6',
  automatic: true,
  remote: true,
  reports: true,
  pedalRoles: false
}
/** Only plays unwritten changes in SOUND mode, and doesn't tell what happens on its panel. */
const EDITOR_5: Mp8Firmware = { ...EDITOR_6, version: 'V2.15 Editor 5', reports: false }
const settled = (): Promise<unknown> => vi.advanceTimersByTimeAsync(3000)

/** An MP8 that goes where it is told, one thing at a time, and reports it. */
let log: string[]
let sentTo: (number | null)[]
let panel: (p: Mp8Panel) => void
let busy: boolean
let reportDelay: number
const report = (slot: number, mode: Mp8Panel['mode'] = 'setup'): void =>
  panel({ slot, name: '', mode, pedalSteps: true })

async function start(mp8: Mp8Firmware | null = EDITOR_6) {
  setActivePinia(createPinia())
  useMidiStatus().value = {
    inputs: [],
    outputs: [],
    input: 'USB-MIDI',
    output: 'USB-MIDI',
    connected: true,
    error: null
  }
  const session = useSession()
  session.live = false
  await session.loadSongs()
  await session.loadBase(entry, makeStored())
  session.openSlot(0)
  const firmware = useFirmware()
  await settled()
  firmware.status = { ...firmware.status, mp8 }
  const follow = useFollow()
  follow.bind()
  return { session, follow, firmware, notes: useNotes(), ui: useUi() }
}

beforeEach(() => {
  vi.useFakeTimers()
  log = []
  sentTo = []
  busy = false
  reportDelay = 20
  const mem = new Map<string, string>()
  const storage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => mem.set(k, v)
  }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('document', { activeElement: null })
  vi.stubGlobal('HTMLInputElement', class {})
  vi.stubGlobal('HTMLTextAreaElement', class {})
  vi.stubGlobal('window', {
    localStorage: storage,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    mp8: {
      songs: { load: async () => null, save: async () => undefined },
      library: { list: async () => [], save: async () => entry },
      firmware: { status: async () => useFirmware().status, onStatus: () => () => undefined },
      midi: {
        status: () => new Promise(() => undefined), // set by start()
        onStatus: () => () => undefined,
        onPanel: (cb: typeof panel) => ((panel = cb), () => undefined),
        writeAll: async () => ({ file: 'w.syx', ms: 1 }),
        readSetups: () => new Promise(() => undefined),
        sendCurrent: async (b: Uint8Array, slot?: number | null) => {
          const r = parseDump(b).records[0]
          sentTo.push(slot ?? null)
          log.push(`send ${getName(r)} ${r[VOL]} ${pedalTarget(r)}`)
        },
        playNote: async (n: number, v: number) => void log.push(`note ${n} ${v}`),
        remote: async (a: RemoteAction) => {
          if (busy) throw new Error('The editor is still busy with the MP8')
          busy = true
          await new Promise((r) => setTimeout(r, 100))
          busy = false
          const slot = a.do === 'choose' ? a.slot : 0
          log.push(`choose ${slot}`)
          setTimeout(() => report(slot), reportDelay)
          return { slot, name: '', mode: 'setup', pedalSteps: true }
        }
      }
    }
  })
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('the MP8 follows the editor', () => {
  it('goes where the user goes, once', async () => {
    const { session, follow } = await start()
    follow.openSlot(5)
    expect(session.currentKey).toBe('slot:5')
    await settled()
    expect(log).toEqual(['choose 5'])
    expect(session.bufferState).toMatchObject({ inSync: true, isCurrent: true })
  })

  it('sends the edited version after the stored one was loaded', async () => {
    const { session, follow } = await start(EDITOR_5)
    session.openSlot(5)
    session.setByte(VOL, 50)
    follow.openSlot(5)
    await settled()
    expect(log).toEqual(['choose 5', 'send Setup 5 50 null'])
    expect(session.bufferState!.inSync).toBe(true)
  })

  it('plays unwritten changes in their slot right away, if the MP8 can', async () => {
    const { session, follow } = await start()
    session.openSlot(5)
    session.setByte(VOL, 50)
    session.openSlot(9)
    follow.openSlot(5)
    await settled()
    expect(log).toEqual(['send Setup 5 50 null'])
    expect(sentTo).toEqual([5])
    // Its report of having gone there is no reason to send again.
    report(5)
    await settled()
    expect(log).toHaveLength(1)
  })

  it('waits for a dialog about a setup, but not for the one about the firmware', async () => {
    const { session, ui } = await start()
    ui.dialog = 'write'
    report(6)
    await settled()
    expect(session.currentKey).toBe('slot:0')
    ui.dialog = 'firmware'
    await settled()
    expect(session.currentKey).toBe('slot:6')
  })

  it('live, the pedal also leads to the unwritten version', async () => {
    const { session } = await start()
    session.openSlot(6)
    session.setByte(VOL, 60)
    session.openSlot(5)
    session.live = true
    report(6)
    await settled()
    expect(session.currentKey).toBe('slot:6')
    expect(log).toEqual(['send Setup 6 60 null'])
    expect(sentTo).toEqual([6])
    expect(session.bufferState).toMatchObject({ inSync: true })
    // The answer of the MP8 changes nothing.
    report(6)
    await settled()
    expect(session.currentKey).toBe('slot:6')
  })

  it('without live, it says that the MP8 plays the stored version', async () => {
    const { session } = await start()
    session.openSlot(6)
    session.setByte(VOL, 60)
    session.openSlot(5)
    report(6)
    await settled()
    expect(log).toEqual([])
    expect(session.bufferState).toMatchObject({ inSync: false, stored: true })
  })

  it('notices with older firmware, too, that a remote pedal loaded the stored version', async () => {
    const { session, follow } = await start(EDITOR_5)
    session.openSlot(5)
    session.setByte(VOL, 50)
    await session.sendNow()
    expect(session.bufferState!.inSync).toBe(true)
    follow.onRemote({ slot: 5, name: 'Setup 5', mode: 'setup', pedalSteps: true })
    await settled()
    expect(session.bufferState).toMatchObject({ inSync: false, stored: true })
  })

  it('ends at the last of many quick clicks, whatever is reported meanwhile', async () => {
    for (reportDelay of [0, 20, 400]) {
      log = []
      const { session, follow } = await start()
      for (const [slot, pause] of [
        [5, 200],
        [6, 30],
        [7, 230],
        [8, 60],
        [9, 0]
      ]) {
        follow.openSlot(slot)
        await vi.advanceTimersByTimeAsync(pause)
        expect(session.currentKey).toBe(`slot:${slot}`)
      }
      await settled()
      expect(session.currentKey).toBe('slot:9')
      expect(log.at(-1)).toBe('choose 9')
      expect(log).not.toContain('choose 6')
    }
  })

  it('waits while something else uses the MP8, then goes to the newest', async () => {
    const { session, follow } = await start()
    busy = true
    follow.openSlot(5)
    await vi.advanceTimersByTimeAsync(800)
    follow.openSlot(6)
    await vi.advanceTimersByTimeAsync(800)
    expect(log).toEqual([])
    busy = false
    await settled()
    expect(log).toEqual(['choose 6'])
    expect(session.sendError).toBeNull()
  })

  it('waits for the end of a transfer', async () => {
    const { session, follow } = await start()
    session.writing = true
    follow.openSlot(5)
    await settled()
    expect(log).toEqual([])
    session.writing = false
    await settled()
    expect(log).toEqual(['choose 5'])
  })

  it('only sends the setup with other firmware, and is silent without an MP8', async () => {
    const { follow } = await start(null)
    follow.openSlot(5)
    await settled()
    expect(log).toEqual(['send Setup 5 1 null'])
    useMidiStatus().value = { ...useMidiStatus().value, output: null, connected: false }
    follow.openSlot(6)
    await settled()
    expect(log).toHaveLength(1)
  })

  it('can be switched off', async () => {
    const { follow } = await start()
    follow.pianoFollows = false
    follow.openSlot(5)
    await settled()
    expect(log).toEqual([])
  })

  it('goes to the part of the song that was opened, with its pedal target', async () => {
    const { session, follow } = await start(EDITOR_5)
    const songs = useSongs()
    songs.create(5)
    songs.addSlot(songs.current!, 6)
    songs.addSetup(songs.current!, songs.current!.steps[0])
    songs.setLoop(songs.current!, true)
    const first = songs.current!.start!
    follow.openSlot(first + 2)
    await settled()
    expect(log).toEqual([`choose ${first + 2}`, `send 3 Setup 5 1 ${first}`])
    // Live edits must not lead the pedal out of the song either.
    session.live = true
    session.setByte(VOL, 60)
    await settled()
    expect(log.at(-1)).toBe(`send 3 Setup 5 60 ${first}`)
  })
})

describe('the editor follows the MP8', () => {
  it('opens what the MP8 plays and sends nothing back', async () => {
    const { session } = await start()
    report(7)
    await settled()
    expect(session.currentKey).toBe('slot:7')
    expect(log).toEqual([])
    report(9, 'sound')
    expect(session.currentKey).toBe('slot:7')
  })

  it('shows that unwritten changes are not what is heard', async () => {
    const { session } = await start()
    session.openSlot(7)
    session.setByte(VOL, 50)
    session.openSlot(0)
    report(7)
    expect(session.recordAt(7)[VOL]).toBe(50)
    expect(session.bufferState).toMatchObject({ isCurrent: true, inSync: false })
    expect(log).toEqual([])
  })

  it('goes back and forth without loops', async () => {
    const { session, follow } = await start()
    follow.openSlot(5)
    await settled()
    report(7)
    await settled()
    follow.openSlot(5)
    await settled()
    expect(session.currentKey).toBe('slot:5')
    expect(log).toEqual(['choose 5', 'choose 5'])
  })

  it('waits for a drag or dialog, ignores reports while writing, and can be switched off', async () => {
    const { session, follow, ui } = await start()
    ui.pointerDown = true
    report(7)
    report(8)
    await settled()
    expect(session.currentKey).toBe('slot:0')
    ui.pointerDown = false
    await settled()
    expect(session.currentKey).toBe('slot:8')
    session.writing = true
    report(9)
    session.writing = false
    await settled()
    expect(session.currentKey).toBe('slot:8')
    follow.editorFollows = false
    report(9)
    await settled()
    expect(session.currentKey).toBe('slot:8')
  })

  it('leaves an open song and an open capture alone', async () => {
    const { session, ui } = await start()
    ui.songId = 'x'
    report(7)
    expect([ui.songId, session.currentKey]).toEqual(['x', 'slot:7'])
    session.docs.set('capture:a', {
      key: 'capture:a',
      slot: null,
      record: makeStored()[0],
      base: null,
      title: ''
    })
    session.openDoc('capture:a')
    report(8)
    await settled()
    expect(session.currentKey).toBe('capture:a')
  })
})

describe('playing the MP8 from the screen', () => {
  it('ends every note, also when gliding or going to another setup', async () => {
    const { notes, follow } = await start()
    notes.press(60, 90)
    notes.press(60, 100)
    notes.press(62, 80)
    follow.openSlot(5)
    await settled()
    expect(log).toEqual(['note 60 90', 'note 60 0', 'note 62 80', 'note 62 0', 'choose 5'])
    notes.press(64, 80)
    report(7)
    await settled()
    expect(log.slice(-2)).toEqual(['note 64 80', 'note 64 0'])
  })

  it('tries again until the end of a note got through', async () => {
    const { notes } = await start()
    notes.press(60, 90)
    await settled()
    const play = window.mp8.midi.playNote
    window.mp8.midi.playNote = async () => {
      throw new Error('no')
    }
    void notes.release()
    await vi.advanceTimersByTimeAsync(300)
    window.mp8.midi.playNote = play
    await settled()
    expect(log).toEqual(['note 60 90', 'note 60 0'])
  })

  it('ends the note when a transfer begins, and plays nothing without the MP8', async () => {
    const { notes, session } = await start()
    notes.press(60, 90)
    session.writing = true
    notes.press(61, 90)
    session.writing = false
    useMidiStatus().value = { ...useMidiStatus().value, connected: false }
    notes.press(62, 90)
    await settled()
    expect(log).toEqual(['note 60 90', 'note 60 0'])
    expect(notes.sounding).toBeNull()
  })
})
