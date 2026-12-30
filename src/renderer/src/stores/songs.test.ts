import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { RECORD_SIZE, getName, setName } from '@shared/mp8/sysex'
import { SECTIONS, field } from '@shared/mp8/layout'
import { pedalRole, pedalTarget } from '@shared/mp8/pedal'
import { checkSongsFile, type SongsFile } from '@shared/mp8/songs'
import type { LibraryEntry } from '@shared/api'
import { useSession } from './session'
import { useSongs } from './songs'

/** Banks of 32: 16 setups, then 16 factory templates; the user's own at the end of bank 6. */
function makeStored(): Uint8Array[] {
  const own: Record<number, string> = { 189: 'Afrika Solo', 190: 'Afrika', 191: 'Superstition' }
  return Array.from({ length: 256 }, (_, i) => {
    const r = new Uint8Array(RECORD_SIZE)
    const template = i % 32 >= 16 && !own[i]
    setName(r, own[i] ?? (template ? `${(i % 4) + 1}CH MIDImaster` : `Setup ${i}`))
    r[VOL] = template ? 100 : i % 128
    return r
  })
}
const INT1 = SECTIONS[0]
const VOL = INT1.base + field(INT1, 'volume').rel
const entry = (source: 'mp8' | 'app' = 'mp8'): LibraryEntry => ({
  file: 'x_DumpAll.syx',
  kind: 'all',
  source,
  size: 110599,
  mtime: 1,
  channel: 0
})

let file: string | null
async function setup() {
  setActivePinia(createPinia())
  const session = useSession()
  session.live = false
  await session.loadSongs()
  await session.loadBase(entry(), makeStored())
  return { session, songs: useSongs() }
}
/** Afrika, Afrika Solo, Afrika. */
async function afrika() {
  const x = await setup()
  x.songs.create(190)
  x.songs.addSlot(x.songs.current!, 189)
  x.songs.addSetup(x.songs.current!, x.songs.current!.steps[0])
  return x
}
type Session = ReturnType<typeof useSession>
const image = (s: Session): Uint8Array[] => Array.from({ length: 256 }, (_, i) => s.recordAt(i))
const names = (s: Session, from: number, n: number): string[] =>
  Array.from({ length: n }, (_, i) => getName(s.recordAt(from + i)))
const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.compare(a, b) === 0
const pendingSlots = (s: Session): number[] => s.pending.map((d) => d.slot!)

describe('pedal songs', () => {
  // Saves are debounced; fake timers keep them from leaking into the next test.
  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })
  beforeEach(() => {
    vi.useFakeTimers()
    file = null
    const mem = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => mem.set(k, v)
    })
    vi.stubGlobal('window', {
      mp8: {
        midi: {
          sendCurrent: vi.fn(async () => undefined),
          writeAll: vi.fn(async () => ({ file: 'w.syx', ms: 1 }))
        },
        library: { list: vi.fn(async () => []) },
        songs: {
          load: async () => file,
          save: async (json: string) => void (file = json)
        }
      }
    })
  })

  it('places Afrika, Solo, Afrika around the existing slots', async () => {
    const { session, songs } = await afrika()
    expect(songs.current!.start).toBe(188)
    expect(names(session, 188, 4)).toEqual([
      '1 Afrika',
      '2 Afrika Solo',
      '3 Afrika',
      'Superstition'
    ])
    expect(pendingSlots(session)).toEqual([188, 189, 190])
  })

  it('edits every copy at once, as one undo step per drag', async () => {
    const { session } = await afrika()
    const steps = session.undoStack.length
    session.openSlot(188)
    expect(session.currentKey).toBe('slot:190')
    session.setField(INT1, field(INT1, 'volume'), 11)
    session.setField(INT1, field(INT1, 'volume'), 12)
    expect(session.undoStack).toHaveLength(steps + 1)
    expect([188, 189, 190].map((i) => session.recordAt(i)[VOL])).toEqual([12, 189 % 128, 12])
    expect(names(session, 188, 3)).toEqual(['1 Afrika', '2 Afrika Solo', '3 Afrika'])
    expect(session.changes).toHaveLength(1)
    session.undo()
    expect([188, 190].map((i) => session.recordAt(i)[VOL])).toEqual([190 % 128, 190 % 128])
  })

  it('reverts a linked setup to its own data, not to the template in the slot', async () => {
    const { session } = await afrika()
    session.openSlot(188)
    session.setField(INT1, field(INT1, 'volume'), 11)
    session.revertAll()
    expect(session.recordAt(188)[VOL]).toBe(190 % 128)
  })

  it('renames all copies and keeps the part numbers', async () => {
    const { session } = await afrika()
    session.openSlot(190)
    session.setName('Africa')
    expect(names(session, 188, 3)).toEqual(['1 Africa', '2 Afrika Solo', '3 Africa'])
  })

  it('splits off a variant', async () => {
    const { session, songs } = await afrika()
    songs.makeVariant(songs.current!, 2)
    expect(names(session, 188, 3)).toEqual(['1 Afrika', '2 Afrika Solo', '3 Afrika 2'])
    session.openSlot(190)
    session.setField(INT1, field(INT1, 'volume'), 5)
    expect(session.recordAt(188)[VOL]).toBe(190 % 128)
    songs.remove(songs.current!.id)
    expect(image(session)).toEqual(makeStored())
  })

  it('loops: only the last part leads back, and edits keep that', async () => {
    const { session, songs } = await afrika()
    const targets = (): (number | null)[] =>
      [188, 189, 190].map((i) => pedalTarget(session.recordAt(i)))
    expect(targets()).toEqual([189, 190, null])
    songs.setGuard(songs.current!, true)
    songs.setLoop(songs.current!, true)
    // The first and last part are the same linked setup, but go to different places.
    expect(targets()).toEqual([189, 190, 188])
    expect(session.layout.has(191)).toBe(false)
    session.openSlot(188)
    session.setField(INT1, field(INT1, 'volume'), 11)
    session.setPedal(189, 3) // the song decides
    expect(targets()).toEqual([189, 190, 188])
    expect(session.changes).toHaveLength(1)
    songs.setLoop(songs.current!, false)
    expect(targets()).toEqual([189, 190, null])
  })

  it('leads through every part and the extra one, whatever SYSTEM says', async () => {
    const { session, songs } = await afrika()
    songs.setGuard(songs.current!, true)
    // The last slot is the end of the song: from there on, SYSTEM decides.
    const start = songs.current!.start!
    const targets = [0, 1, 2, 3].map((i) => pedalTarget(session.recordAt(start + i)))
    expect(targets).toEqual([start + 1, start + 2, start + 3, null])
  })

  it('gives a setup its own pedal function back after a song', async () => {
    const { session, songs } = await setup()
    session.setPedal(190, 'own')
    const before = image(session)
    songs.create(190)
    songs.addSlot(songs.current!, 189)
    songs.addSetup(songs.current!, songs.current!.steps[0])
    const roles = [188, 189, 190].map((i) => pedalRole(session.recordAt(i)))
    expect(roles).toEqual([189, 190, null])
    // Also after a restart in between.
    await vi.advanceTimersByTimeAsync(1000)
    expect(() => checkSongsFile(JSON.parse(file!))).not.toThrow()
    songs.remove(songs.current!.id)
    expect(image(session)).toEqual(before)
  })

  it('refuses a song that does not fit and leaves everything alone', async () => {
    const { session, songs } = await afrika()
    let n = 3
    while (songs.addSetup(songs.current!, songs.current!.steps[n % 2]) && n < 40) n++
    expect(n).toBe(16)
    expect(songs.error).toContain('16 slots')
    expect(songs.current!.steps).toHaveLength(16)
    expect(session.recordAt(191)).toEqual(makeStored()[191])
  })

  it('asks before moving a song that is on the MP8', async () => {
    const { session, songs } = await afrika()
    await session.writeSlots(pendingSlots(session))
    expect(session.pending).toHaveLength(0)
    expect(songs.addSetup(songs.current!, songs.current!.steps[1])).toBe(false)
    expect(songs.current!.steps).toHaveLength(3)
    expect(songs.pendingMove).toMatchObject({ from: 188 })
    songs.pendingMove!.apply()
    expect(songs.current!.steps).toHaveLength(4)
    // Shortening keeps the position.
    const start = songs.current!.start
    await session.writeSlots(pendingSlots(session))
    songs.removeStep(songs.current!, 3)
    expect(songs.current!.start).toBe(start)
  })

  it('restores songs from the file and re-applies them to an older image', async () => {
    const a = await afrika()
    a.session.openSlot(190)
    a.session.setField(INT1, field(INT1, 'volume'), 33)
    await vi.advanceTimersByTimeAsync(400)
    expect(file).toContain('Afrika')
    const before = image(a.session)
    const b = await setup()
    expect(image(b.session)).toEqual(before)
    expect(b.session.mp8Edits).toHaveLength(0)
  })

  it('does not overwrite a damaged songs file', async () => {
    file = '{"version":1}'
    const { session, songs } = await setup()
    expect(session.songsError).toContain('incomplete')
    songs.create(190)
    expect(songs.list).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(400)
    expect(file).toBe('{"version":1}')
  })

  it('offers a change stored on the MP8 and applies it to all copies', async () => {
    const { session } = await afrika()
    await session.writeSlots(pendingSlots(session))
    const dump = image(session).map((r) => r.slice())
    dump[188][VOL] = 77
    await session.loadBase(entry(), dump)
    // The PC's version wins until the user decides.
    expect(session.recordAt(188)[VOL]).toBe(190 % 128)
    expect(session.mp8Edits).toHaveLength(1)
    session.resolveMp8Edit(session.mp8Edits[0], true)
    expect([188, 190].map((i) => session.recordAt(i)[VOL])).toEqual([77, 77])
  })

  it('never touches a protected slot, and deleting all songs restores every byte', async () => {
    let seed = 7
    const rnd = (n: number): number => (seed = (seed * 48271) % 2147483647) % n
    for (let round = 0; round < 12; round++) {
      const { session, songs } = await setup()
      const original = makeStored()
      const protectedSlot = (i: number): boolean => !getName(original[i]).includes('MIDImaster')
      for (let op = 0; op < 40; op++) {
        const song = songs.list.length ? songs.list[rnd(songs.list.length)] : null
        const kind = rnd(10)
        if (!song || kind === 0) songs.create([190, 189, 191, 3, 40][rnd(5)])
        else if (kind < 4) songs.addSlot(song, [190, 189, 191, 3, 188, 20][rnd(6)])
        else if (kind === 4 && song.steps.length) songs.removeStep(song, rnd(song.steps.length))
        else if (kind === 5) songs.moveStep(song, 0, song.steps.length - 1)
        else if (kind === 6 && rnd(2)) songs.setLoop(song, !song.loop)
        else if (kind === 6) songs.setGuard(song, !song.guard)
        else if (kind === 7 && song.steps.length) songs.makeVariant(song, rnd(song.steps.length))
        else if (kind === 8) songs.remove(song.id)
        else if (session.undoStack.length) session.undo()
        songs.pendingMove?.apply()

        const now = image(session)
        now.forEach((r, i) => {
          if (!protectedSlot(i)) return
          const p = session.layout.get(i)
          if (!p) expect(same(r, original[i])).toBe(true)
          // A protected slot a song uses: its setup must still exist in some slot.
          else {
            const owner = Object.values(session.songs.setups).find((s) => s.home === i)
            expect(owner).toBeDefined()
            expect(
              now.some((x, j) => session.layout.get(j)?.setup === owner!.id && x[VOL] === r[VOL]) ||
                session.layout.get(i)!.setup !== owner!.id
            ).toBe(true)
            expect([...session.layout.values()].some((q) => q.setup === owner!.id)).toBe(true)
          }
        })
        for (const [slot, p] of session.layout) {
          expect(getName(now[slot])).toBe(p.name)
          if (p.song) expect(pedalTarget(now[slot])).toBe(p.pedal ?? null)
        }
        const records = Object.fromEntries(
          Object.keys(session.songs.setups).map((id) => [
            id,
            Array.from(now[[...session.layout].find(([, p]) => p.setup === id)![0]])
          ])
        )
        const f: SongsFile = { version: 1, state: session.songs, meta: session.songMeta, records }
        expect(() => checkSongsFile(JSON.parse(JSON.stringify(f)))).not.toThrow()
      }
      for (const s of [...songs.list]) songs.remove(s.id)
      expect(image(session).every((r, i) => same(r, original[i]))).toBe(true)
      while (session.undoStack.length) session.undo()
      expect(image(session).every((r, i) => same(r, original[i]))).toBe(true)
    }
  })
})
