import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { RECORD_SIZE, parseDump, setName } from '@shared/mp8/sysex'
import { pedalTarget } from '@shared/mp8/pedal'
import type { LibraryEntry } from '@shared/api'
import { useSession } from './session'

const VOL = 100
const entry = (file: string): LibraryEntry => ({
  file,
  kind: 'all',
  source: 'mp8',
  size: 110599,
  mtime: 1,
  channel: 0
})
const makeStored = (): Uint8Array[] =>
  Array.from({ length: 256 }, (_, i) => {
    const r = new Uint8Array(RECORD_SIZE).fill(127)
    setName(r, `Setup ${i}`)
    r[VOL] = 1
    return r
  })

describe('reading single setups from the MP8', () => {
  let piano: Uint8Array[]
  let saved: Uint8Array[]
  let asked: number[][]
  async function start() {
    const s = useSession()
    s.live = false
    await s.loadSongs()
    await s.loadBase(entry('base.syx'), makeStored())
    return s
  }
  beforeEach(() => {
    piano = makeStored()
    saved = []
    asked = []
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined })
    vi.stubGlobal('window', {
      mp8: {
        songs: { load: async () => null, save: async () => undefined },
        library: {
          list: async () => [],
          save: async (name: string, bytes: Uint8Array) => {
            saved.push(bytes)
            return entry(`${name}.syx`)
          }
        },
        midi: {
          // Like the way to the main process, which refuses reactive objects.
          writeAll: async (bytes: Uint8Array, _label: string, slots: number[]) => {
            structuredClone([bytes, slots])
            return { file: 'w.syx', ms: 1, single: true }
          },
          readSetups: async (slots: number[]) => {
            asked.push(slots)
            return slots.map((i) => piano[i].slice())
          }
        }
      }
    })
    setActivePinia(createPinia())
  })

  it('changes nothing while the MP8 holds the same', async () => {
    const s = await start()
    expect(await s.readSlots([5, 5, 6])).toEqual([])
    expect(asked).toEqual([[5, 6]])
    expect(saved).toHaveLength(0)
  })

  it('updates an open setup without edits, and keeps the image for the next start', async () => {
    const s = await start()
    s.openSlot(5)
    piano[5][VOL] = 9
    piano[7][VOL] = 9 // not asked for
    expect(await s.readSlots([5, 6])).toEqual([5])
    expect(s.working![VOL]).toBe(9)
    expect(s.pending).toHaveLength(0)
    const image = parseDump(saved[0]).records
    expect([image[5][VOL], image[6][VOL], image[7][VOL]]).toEqual([9, 1, 1])
    expect(s.baseEntry!.file).toContain('READ')
  })

  it('keeps edits, and reports that the MP8 changed too', async () => {
    const s = await start()
    s.openSlot(5)
    s.setByte(VOL, 50)
    piano[5][VOL] = 9
    expect(await s.readSlots([5])).toEqual([5])
    expect(s.recordAt(5)[VOL]).toBe(50)
    expect(s.conflicted.map((d) => d.slot)).toEqual([5])
  })

  it('after writing, a slot that did not arrive waits to be written again', async () => {
    const s = await start()
    s.openSlot(5)
    s.setByte(VOL, 50)
    s.openSlot(6)
    s.setByte(VOL, 60)
    await s.writeSlots(reactive([5, 6]))
    piano[6][VOL] = 60 // slot 5 is missing on the MP8
    expect(await s.readSlots([5, 6], true)).toEqual([5])
    expect(s.pending.map((d) => d.slot)).toEqual([5])
    expect(s.recordAt(5)[VOL]).toBe(50)
    expect(s.conflicted).toHaveLength(0)
  })

  it('an error leaves everything alone and allows another try', async () => {
    const s = await start()
    window.mp8.midi.readSetups = async () => {
      throw new Error('no answer')
    }
    await expect(s.readSlots([5])).rejects.toThrow('no answer')
    expect(s.reading).toBe(false)
    expect(s.stored![5][VOL]).toBe(1)
  })

  it('two setups can form a pedal loop, as undoable edits', async () => {
    const s = await start()
    s.openSlot(5)
    s.setPedal(5, 190)
    s.setPedal(190, 5)
    expect([pedalTarget(s.recordAt(5)), pedalTarget(s.recordAt(190))]).toEqual([190, 5])
    expect(s.changes).toMatchObject([{ label: 'Foot switch', from: 'As in SYSTEM', to: '6-8-C' }])
    s.undo()
    s.undo()
    expect(s.pending).toHaveLength(0)
  })
})
