import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { RECORD_SIZE, getName, setName } from '@shared/mp8/sysex'
import { SECTIONS, field } from '@shared/mp8/layout'
import type { LibraryEntry } from '@shared/api'
import { useSession } from './session'

function makeStored(): Uint8Array[] {
  return Array.from({ length: 256 }, (_, i) => {
    const r = new Uint8Array(RECORD_SIZE)
    setName(r, i === 190 ? 'Afrika' : i === 189 ? 'Afrika Solo' : `Setup ${i}`)
    for (const s of SECTIONS) {
      r[s.base + field(s, 'keyLo').rel] = 21
      r[s.base + field(s, 'keyHi').rel] = 108
      r[s.base + field(s, 'volume').rel] = 100
    }
    return r
  })
}

const entry: LibraryEntry = {
  file: 'x_DumpAll.syx',
  kind: 'all',
  source: 'mp8',
  size: 110599,
  mtime: Date.now(),
  channel: 0
}

describe('session store', () => {
  beforeEach(() => {
    const mem = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => mem.set(k, v)
    })
    vi.stubGlobal('window', { mp8: { midi: { sendCurrent: vi.fn(async () => undefined) } } })
    setActivePinia(createPinia())
  })

  it('edits, coalesces a drag into one undo step, undoes and redoes', async () => {
    const s = useSession()
    s.live = false
    await s.loadBase(entry, makeStored())
    s.openSlot(190)
    const int1 = SECTIONS[0]
    s.setField(int1, field(int1, 'volume'), 90)
    s.setField(int1, field(int1, 'volume'), 80)
    s.setField(int1, field(int1, 'volume'), 70)
    expect(s.undoStack).toHaveLength(1)
    expect(s.working![int1.base + 21]).toBe(70)
    expect(s.pending.map((d) => d.slot)).toEqual([190])
    s.undo()
    expect(s.working![int1.base + 21]).toBe(100)
    expect(s.pending).toHaveLength(0)
    s.redo()
    expect(s.working![int1.base + 21]).toBe(70)
  })

  it('keeps edits per slot when switching', async () => {
    const s = useSession()
    s.live = false
    await s.loadBase(entry, makeStored())
    s.openSlot(190)
    s.setName('Afrika 2')
    s.openSlot(3)
    s.openSlot(190)
    expect(s.workingName).toBe('Afrika 2')
  })

  it('pushes the other end of a key range along', async () => {
    const s = useSession()
    s.live = false
    await s.loadBase(entry, makeStored())
    s.openSlot(0)
    const ext2 = SECTIONS[5]
    s.setField(ext2, field(ext2, 'keyHi'), 10)
    expect(s.working![ext2.base + field(ext2, 'keyLo').rel]).toBe(10)
  })

  it('merges changes onto another slot as one undoable step', async () => {
    const s = useSession()
    s.live = false
    const stored = makeStored()
    // Afrika Solo differs from Afrika in zone 1 range.
    stored[189][SECTIONS[0].base + 6] = 60
    await s.loadBase(entry, stored)
    s.openSlot(190)
    s.setField(SECTIONS[1], field(SECTIONS[1], 'reverb'), 40)
    const preview = s.previewMerge(189)!
    expect(preview.applied).toEqual([SECTIONS[1].base + 23])
    s.applyMerge([{ slot: 189, choices: {} }])
    expect(s.pending.map((d) => d.slot)).toEqual([189, 190])
    const solo = s.docs.get('slot:189')!.record
    expect(solo[SECTIONS[1].base + 23]).toBe(40)
    expect(solo[SECTIONS[0].base + 6]).toBe(60)
    expect(getName(solo)).toBe('Afrika Solo')
    s.undo()
    expect(s.pending.map((d) => d.slot)).toEqual([190])
  })

  it('opens a received Dump Current in the slot with the same name, undoably', async () => {
    const s = useSession()
    s.live = false
    const stored = makeStored()
    await s.loadBase(entry, stored)
    const rec = stored[190].slice()
    rec[SECTIONS[2].base + 21] = 33
    s.onReceived({ ...entry, kind: 'current', file: 'y.syx' }, frame(rec))
    expect(s.currentKey).toBe('slot:190')
    expect(s.working![SECTIONS[2].base + 21]).toBe(33)
    s.undo()
    expect(s.working![SECTIONS[2].base + 21]).toBe(100)
  })
})

function frame(record: Uint8Array): Uint8Array {
  const out = new Uint8Array(RECORD_SIZE + 7)
  out.set([0xf0, 0x40, 0, 0x20, 0, 0x0e])
  out.set(record, 6)
  out[out.length - 1] = 0xf7
  return out
}

describe('trying values from a list', () => {
  const sound = SECTIONS[0]
  const f = field(sound, 'cutoff')
  async function opened(): Promise<ReturnType<typeof useSession>> {
    const s = useSession()
    s.live = false
    await s.loadBase(entry, makeStored())
    s.openSlot(5)
    s.setField(sound, f, 40)
    return s
  }
  const value = (s: ReturnType<typeof useSession>): number => s.working![sound.base + f.rel]

  beforeEach(() => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined })
    vi.stubGlobal('window', { mp8: { midi: { sendCurrent: vi.fn(async () => undefined) } } })
    setActivePinia(createPinia())
    vi.useFakeTimers()
    return () => vi.useRealTimers()
  })

  it('is one undo step of its own, however long it takes', async () => {
    const s = await opened()
    s.beginTrial()
    for (const v of [50, 60, 70]) {
      s.setField(sound, f, v)
      vi.advanceTimersByTime(5000)
    }
    s.endTrial(true)
    expect(s.undoStack).toHaveLength(2)
    s.setField(sound, f, 71)
    expect(s.undoStack).toHaveLength(3)
    s.undo()
    s.undo()
    expect(value(s)).toBe(40)
  })

  it('leaves no trace when it is cancelled or ends where it began', async () => {
    const s = await opened()
    s.setByte(sound.base + 2, 3)
    s.undo()
    for (const keep of [false, true]) {
      s.beginTrial()
      s.setField(sound, f, 50)
      s.setField(sound, f, keep ? 40 : 60)
      s.endTrial(keep)
      expect(value(s)).toBe(40)
      expect(s.undoStack).toHaveLength(1)
      expect(s.redoStack).toHaveLength(1)
    }
  })
})
