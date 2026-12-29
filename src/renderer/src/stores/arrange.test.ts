import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { RECORD_SIZE, getName, parseDump, setName, slotLabel } from '@shared/mp8/sysex'
import { SECTIONS, field } from '@shared/mp8/layout'
import { pedalTarget, setPedalTarget } from '@shared/mp8/pedal'
import { checkSongsFile } from '@shared/mp8/songs'
import type { LibraryEntry } from '@shared/api'
import { useArrange } from './arrange'
import { useSession } from './session'
import { useSongs } from './songs'

const INT1 = SECTIONS[0]
const VOLUME = field(INT1, 'volume')
const VOL = INT1.base + VOLUME.rel
const entry: LibraryEntry = {
  file: 'x_DumpAll.syx',
  kind: 'all',
  source: 'mp8',
  size: 110599,
  mtime: 1,
  channel: 0
}
/** Banks of 32: 16 setups, then 16 factory templates; Afrika and others at the end of bank 6. */
function makeStored(): Uint8Array[] {
  const own: Record<number, string> = { 189: 'Afrika Solo', 190: 'Afrika', 191: 'Superstition' }
  return Array.from({ length: 256 }, (_, i) => {
    const r = new Uint8Array(RECORD_SIZE)
    const template = i % 32 >= 16 && !own[i]
    setName(r, own[i] ?? (template ? `${(i % 4) + 1}CH MIDImaster` : `Setup ${i}`))
    r[VOL] = template ? 100 : i % 128
    setPedalTarget(r, null)
    return r
  })
}

let sent: Uint8Array[]
type Session = ReturnType<typeof useSession>
const image = (s: Session): Uint8Array[] =>
  Array.from({ length: 256 }, (_, i) => s.recordAt(i).slice())
const nameAt = (s: Session, slot: number): string => getName(s.recordAt(slot))
const targetOf = (s: Session, slot: number): number | null => pedalTarget(s.recordAt(slot))
const pendingSlots = (s: Session): number[] => s.pending.map((d) => d.slot!)

async function setup(change?: (records: Uint8Array[]) => void) {
  setActivePinia(createPinia())
  const session = useSession()
  session.live = false
  await session.loadSongs()
  const stored = makeStored()
  change?.(stored)
  await session.loadBase(entry, stored)
  return { session, songs: useSongs(), arrange: useArrange() }
}
/** Song in 6-8-A to 6-8-C: Afrika, Afrika Solo, Afrika. */
async function afrika() {
  const x = await setup()
  x.songs.create(190)
  x.songs.addSlot(x.songs.current!, 189)
  x.songs.addSetup(x.songs.current!, x.songs.current!.steps[0])
  expect(x.songs.current!.start).toBe(188)
  return x
}
/** Exactly one step, which undo and redo take back and forth completely. */
function oneStep(session: Session, act: () => void): void {
  const steps = session.undoStack.length
  const [before, songsBefore, keyBefore] = [image(session), session.songs, session.currentKey]
  act()
  expect(session.undoStack).toHaveLength(steps + 1)
  const [after, songsAfter, keyAfter] = [image(session), session.songs, session.currentKey]
  session.undo()
  expect(image(session)).toEqual(before)
  expect(session.songs).toEqual(songsBefore)
  expect(session.currentKey).toBe(keyBefore)
  session.redo()
  expect(image(session)).toEqual(after)
  expect(session.songs).toEqual(songsAfter)
  expect(session.currentKey).toBe(keyAfter)
}
function validSongs(session: Session): void {
  const records = Object.fromEntries(
    Object.keys(session.songs.setups).map((id) => [
      id,
      Array.from(session.recordAt([...session.layout].find(([, p]) => p.setup === id)![0]))
    ])
  )
  const file = { version: 1, state: session.songs, meta: session.songMeta, records }
  expect(() => checkSongsFile(JSON.parse(JSON.stringify(file)))).not.toThrow()
  for (const [slot, p] of session.layout) {
    expect(nameAt(session, slot)).toBe(p.name)
    if (p.song) expect(targetOf(session, slot)).toBe(p.pedal ?? null)
  }
}

describe('moving setups in the grid', () => {
  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })
  beforeEach(() => {
    vi.useFakeTimers()
    sent = []
    const mem = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => mem.set(k, v)
    })
    vi.stubGlobal('window', {
      mp8: {
        midi: {
          sendCurrent: async (b: Uint8Array) => void sent.push(parseDump(b).records[0]),
          writeAll: async () => ({ file: 'w.syx', ms: 1 })
        },
        library: { list: async () => [] },
        songs: { load: async () => null, save: async () => undefined }
      }
    })
  })

  describe('swap', () => {
    it('changes places and lets every pedal follow its setup', async () => {
      const { session, arrange } = await setup((r) => {
        setPedalTarget(r[7], 3) // from elsewhere
        setPedalTarget(r[200], 40)
        setPedalTarget(r[3], 40) // each other
        setPedalTarget(r[40], 3)
        setPedalTarget(r[41], 41) // not involved
      })
      const plan = arrange.plan('swap', 3, 40)
      expect(plan.status).toBe('ok')
      expect([...plan.names].sort()).toEqual([
        [3, 'Setup 40'],
        [40, 'Setup 3']
      ])
      expect(plan.extra).toEqual([7, 200])
      expect(plan.notes[0]).toContain('4 slots to write')
      oneStep(session, () => arrange.drop('swap', 3, 40))
      expect([nameAt(session, 3), nameAt(session, 40)]).toEqual(['Setup 40', 'Setup 3'])
      expect([7, 200, 3, 40, 41].map((i) => targetOf(session, i))).toEqual([40, 3, 40, 3, 41])
      expect(pendingSlots(session)).toEqual([3, 7, 40, 200])
    })

    it('takes unwritten drafts along, and undo brings them back', async () => {
      const { session, arrange } = await setup()
      session.openSlot(3)
      session.setField(INT1, VOLUME, 77)
      session.openSlot(40)
      session.setField(INT1, VOLUME, 88)
      session.openSlot(9)
      oneStep(session, () => arrange.drop('swap', 3, 40))
      expect([session.recordAt(3)[VOL], session.recordAt(40)[VOL]]).toEqual([88, 77])
      expect(session.currentKey).toBe('slot:9')
      session.undo()
      expect([session.recordAt(3)[VOL], session.recordAt(40)[VOL]]).toEqual([77, 88])
      expect(pendingSlots(session)).toEqual([3, 40])
    })

    it('swapping back leaves nothing to write', async () => {
      const { session, arrange } = await setup((r) => setPedalTarget(r[7], 3))
      arrange.drop('swap', 3, 40)
      arrange.drop('swap', 40, 3)
      expect(session.pending).toHaveLength(0)
    })

    it('keeps the open setup open, without sending it again', async () => {
      const { session, arrange } = await setup()
      session.live = true
      session.openSlot(3)
      await session.sendNow()
      arrange.drop('swap', 3, 40)
      await vi.advanceTimersByTimeAsync(500)
      expect([session.currentKey, session.workingName]).toEqual(['slot:40', 'Setup 3'])
      expect(session.bufferState).toMatchObject({ inSync: true, isCurrent: true })
      expect(sent).toHaveLength(1)
    })

    it('moves the own slot of a linked copy outside of its song', async () => {
      const { session, songs, arrange } = await setup()
      // The song sits elsewhere, so 190 stays Afrika's own slot.
      songs.create(190)
      songs.setStart(songs.current!, 48)
      const id = songs.current!.steps[0]
      expect(session.songs.setups[id].home).toBe(190)
      oneStep(session, () => arrange.drop('swap', 190, 5))
      expect(session.songs.setups[id].home).toBe(5)
      expect([nameAt(session, 5), nameAt(session, 190)]).toEqual(['Afrika', 'Setup 5'])
      validSongs(session)
      session.openSlot(5)
      session.setField(INT1, VOLUME, 12)
      expect([5, 48, 190].map((i) => session.recordAt(i)[VOL])).toEqual([12, 12, 5])
      songs.remove(songs.current!.id)
      expect(nameAt(session, 5)).toBe('Afrika')
    })
  })

  describe('swap with songs', () => {
    it('refuses to put a setup into a song', async () => {
      const { session, arrange } = await afrika()
      const before = image(session)
      expect(arrange.plan('swap', 3, 189)).toMatchObject({ status: 'blocked' })
      arrange.drop('swap', 3, 189)
      expect(arrange.feedback).toMatchObject({ tone: 'bad' })
      expect(arrange.feedback!.text).toContain('belongs to the song “Afrika”')
      expect(image(session)).toEqual(before)
    })

    it('moves the whole song by any of its parts, and pedals that lead into it', async () => {
      const { session, songs, arrange } = await afrika()
      session.setPedal(7, 188)
      songs.setLoop(songs.current!, true)
      // The second part to 6-5-B, so the song starts at 6-5-A.
      oneStep(session, () => arrange.drop('swap', 189, 177))
      expect(songs.current!).toMatchObject({ start: 176, pinned: true })
      expect([176, 177, 178].map((i) => nameAt(session, i))).toEqual([
        '1 Afrika',
        '2 Afrika Solo',
        '3 Afrika'
      ])
      expect([targetOf(session, 7), targetOf(session, 178)]).toEqual([176, 176])
      expect([188, 189, 190].map((i) => nameAt(session, i))).toEqual([
        '1CH MIDImaster',
        'Afrika Solo',
        'Afrika'
      ])
      validSongs(session)
    })

    it('says what is in the way of a song', async () => {
      const { arrange } = await afrika()
      expect(arrange.plan('swap', 188, 4).title).toContain('would overwrite “Setup 4” in 1-2-A')
      expect(arrange.plan('swap', 190, 1).title).toContain('would not fit')
      // By one slot: Superstition would be lost.
      expect(arrange.plan('swap', 190, 191).title).toContain('“Superstition”')
    })

    it('two parts of a song change places, and the song stays', async () => {
      const { session, songs, arrange } = await afrika()
      session.openSlot(189)
      oneStep(session, () => arrange.drop('swap', 188, 189))
      expect(songs.current!.start).toBe(188)
      expect([188, 189, 190].map((i) => nameAt(session, i))).toEqual([
        '1 Afrika Solo',
        '2 Afrika',
        '3 Afrika'
      ])
      expect(session.linked!.name).toBe('Afrika Solo')
      validSongs(session)
      expect(arrange.plan('swap', 189, 190).status).toBe('same')
    })
  })

  describe('duplicate', () => {
    it('replaces a factory template without asking', async () => {
      const { session, arrange } = await setup((r) => setPedalTarget(r[3], 9))
      expect(arrange.plan('copy', 3, 20)).toMatchObject({ status: 'ok' })
      oneStep(session, () => arrange.drop('copy', 3, 20))
      expect(arrange.asking).toBeNull()
      expect(session.recordAt(20)).toEqual(session.recordAt(3))
      expect(pendingSlots(session)).toEqual([20])
    })

    it('asks before the last one of a template is gone, or a setup of the user', async () => {
      const { session, arrange } = await setup((r) => (r[20][VOL] = 99))
      const before = image(session)
      for (const to of [20, 40]) {
        arrange.drop('copy', 3, to)
        expect(arrange.asking).toMatchObject({ to, status: 'confirm' })
        expect(arrange.asking!.notes[0]).toContain(nameAt(session, to))
        arrange.answer(false)
        expect(image(session)).toEqual(before)
      }
      arrange.drop('copy', 3, 40)
      oneStep(session, () => arrange.answer(true))
      expect(nameAt(session, 40)).toBe('Setup 3')
    })

    it('mentions unwritten changes, and asks again if the slot changed meanwhile', async () => {
      const { session, arrange } = await setup()
      arrange.drop('copy', 3, 40)
      session.editSlot(40, 'x', (r) => (r[VOL] = 1))
      arrange.answer(true)
      expect(arrange.asking!.notes[0]).toContain('not written yet')
      expect(nameAt(session, 40)).toBe('Setup 40')
      arrange.answer(true)
      expect(nameAt(session, 40)).toBe('Setup 3')
    })

    it('a copy out of a song stands on its own', async () => {
      const { session, songs, arrange } = await afrika()
      songs.setLoop(songs.current!, true)
      arrange.drop('copy', 190, 50)
      expect([nameAt(session, 50), targetOf(session, 50)]).toEqual(['Afrika', null])
      session.openSlot(50)
      session.setField(INT1, VOLUME, 1)
      expect(session.recordAt(190)[VOL]).toBe(190 % 128)
    })

    it('never overwrites a song or a linked setup', async () => {
      const { songs, arrange } = await setup()
      songs.create(190)
      songs.setStart(songs.current!, 48)
      expect(arrange.plan('copy', 3, 48).status).toBe('blocked')
      expect(arrange.plan('copy', 3, 190).status).toBe('blocked')
    })
  })

  describe('pedal goes to', () => {
    it('sets the target, offers the way back, and takes it away again', async () => {
      const { session, arrange } = await setup()
      session.openSlot(9)
      oneStep(session, () => arrange.drop('pedal', 3, 40))
      expect(targetOf(session, 3)).toBe(40)
      expect(arrange.feedback!.back).toEqual({ from: 40, to: 3 })
      arrange.drop('pedal', 40, 3)
      expect(targetOf(session, 40)).toBe(3)
      expect(arrange.feedback!.back).toBeUndefined()
      expect(arrange.plan('pedal', 3, 40).title).toContain('next slot again')
      arrange.drop('pedal', 3, 40)
      expect(targetOf(session, 3)).toBeNull()
    })

    it('can lead into a song, but not out of one', async () => {
      const { session, arrange } = await afrika()
      arrange.drop('pedal', 3, 188)
      expect(targetOf(session, 3)).toBe(188)
      expect(arrange.feedback!.back).toBeUndefined()
      expect(arrange.plan('pedal', 189, 3).status).toBe('blocked')
    })
  })

  it('does nothing during a transfer', async () => {
    const { session, arrange } = await setup()
    session.writing = true
    for (const mode of ['swap', 'copy', 'pedal'] as const) {
      arrange.drop(mode, 3, 20)
      expect(arrange.feedback!.tone).toBe('bad')
    }
    session.writing = false
    session.reading = true
    arrange.drop('swap', 3, 20)
    expect(session.undoStack).toHaveLength(0)
  })

  it('random drops keep every setup, every song and every pedal, and undo to the start', async () => {
    let seed = 11
    const rnd = (n: number): number => (seed = (seed * 48271) % 2147483647) % n
    const { session, songs, arrange } = await afrika()
    session.setPedal(7, 188)
    session.setPedal(8, 191)
    const start = image(session)
    const steps = session.undoStack.length
    const slots = [3, 7, 8, 176, 180, 188, 189, 190, 191, 48, 255]
    for (let i = 0; i < 60; i++) {
      arrange.drop('swap', slots[rnd(slots.length)], slots[rnd(slots.length)])
      validSongs(session)
      const all = image(session).map(getName)
      for (const n of ['Setup 3', 'Setup 7', 'Setup 8', 'Superstition'])
        expect(all.filter((x) => x === n)).toHaveLength(1)
      // The pedal still leads to the same setups.
      expect(all[targetOf(session, all.indexOf('Setup 8'))!]).toBe('Superstition')
      const part = session.layout.get(targetOf(session, all.indexOf('Setup 7'))!)
      expect(session.songs.setups[part!.setup].name).toBe('Afrika')
    }
    expect(songs.list).toHaveLength(1)
    expect(session.undoStack.length).toBeGreaterThan(steps + 10)
    while (session.undoStack.length > steps) session.undo()
    expect(image(session)).toEqual(start)
    expect(slotLabel(songs.list[0].start!)).toBe('6-8-A')
  })
})
