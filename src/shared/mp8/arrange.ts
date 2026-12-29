/**
 * Moving setups between slots. Pedal targets name slots, so everything that leads to a setup has to
 * follow it to its new place. Pure, like songs.ts: works out the new contents, changes nothing.
 */
import { pedalTarget, setPedalTarget } from './pedal'
import {
  chainOf,
  layoutOf,
  planChange,
  type Fit,
  type LinkedSetup,
  type Song,
  type SongState
} from './songs'
import { SETUP_COUNT, diffOffsets } from './sysex'

export interface Arrangement {
  /** The same object as before if no song data changed. */
  state: SongState
  /** New contents, only of slots that change. */
  records: Map<number, Uint8Array>
  /** Old slot to new slot, for every setup that moved. */
  moved: Map<number, number>
}

type RecordAt = (slot: number) => Uint8Array

function remap(record: Uint8Array, moved: ReadonlyMap<number, number>): Uint8Array {
  const to = moved.get(pedalTarget(record) ?? -1)
  if (to === undefined) return record
  const out = record.slice()
  setPedalTarget(out, to)
  return out
}

/** Pedal targets and own slots that the songs keep for later. */
function remapState(
  state: SongState,
  moved: ReadonlyMap<number, number>,
  homes: boolean
): SongState {
  let changed = false
  const setups: Record<string, LinkedSetup> = {}
  for (const [id, s] of Object.entries(state.setups)) {
    const next = { ...s }
    if (homes && s.home !== null) next.home = moved.get(s.home) ?? s.home
    if (s.pedal != null && moved.has(s.pedal)) next.pedal = moved.get(s.pedal)!
    if (next.home !== s.home || next.pedal !== s.pedal) changed = true
    setups[id] = next
  }
  const backup: Record<number, number[]> = {}
  for (const [slot, old] of Object.entries(state.backup)) {
    const record = Uint8Array.from(old)
    const next = remap(record, moved)
    backup[Number(slot)] = next === record ? old : Array.from(next)
    if (next !== record) changed = true
  }
  return changed ? { ...state, setups, backup } : state
}

/** Two setups change places. Neither slot may belong to a song. */
export function swapSlots(state: SongState, a: number, b: number, recordAt: RecordAt): Arrangement {
  const moved = new Map([
    [a, b],
    [b, a]
  ])
  const records = new Map<number, Uint8Array>()
  for (let slot = 0; slot < SETUP_COUNT; slot++) {
    const next = remap(recordAt(moved.get(slot) ?? slot), moved)
    if (next === recordAt(slot)) continue
    if (diffOffsets(next, recordAt(slot)).length) records.set(slot, next)
  }
  return { state: remapState(state, moved, true), records, moved }
}

/** Applies a changed song, and lets the pedal targets of other setups follow its parts. */
function moveParts(
  state: SongState,
  next: SongState,
  moved: Map<number, number>,
  recordAt: RecordAt
): Arrangement {
  const plan = planChange(state, next, recordAt)
  const layout = layoutOf(plan.state)
  const records = new Map<number, Uint8Array>()
  for (let slot = 0; slot < SETUP_COUNT; slot++) {
    const planned = plan.records.get(slot) ?? recordAt(slot)
    const record = layout.get(slot)?.song ? planned : remap(planned, moved)
    if (record === recordAt(slot)) continue
    if (diffOffsets(record, recordAt(slot)).length) records.set(slot, record)
  }
  return { state: remapState(plan.state, moved, false), records, moved }
}

/** Moves a whole song. The caller has checked that it fits there (see findFits). */
export function moveSong(
  state: SongState,
  song: Song,
  start: number,
  recordAt: RecordAt
): Arrangement {
  const songs = state.songs.map((s) => (s.id === song.id ? { ...s, start, pinned: true } : s))
  const moved = new Map(chainOf(song).map((_, i) => [song.start! + i, start + i]))
  return moveParts(state, { ...state, songs }, moved, recordAt)
}

/** Two parts of a song change places; the song stays where it is. */
export function swapParts(
  state: SongState,
  song: Song,
  i: number,
  j: number,
  recordAt: RecordAt
): Arrangement {
  const steps = [...song.steps]
  ;[steps[i], steps[j]] = [steps[j], steps[i]]
  const songs = state.songs.map((s) => (s.id === song.id ? { ...s, steps } : s))
  const start = song.start!
  const moved = new Map([
    [start + i, start + j],
    [start + j, start + i]
  ])
  return moveParts(state, { ...state, songs }, moved, recordAt)
}

/** Why a song can't start at a slot: the first slot in the way, or the end of the 256 slots. */
export function whyNoFit(
  state: SongState,
  song: Song,
  start: number,
  free: boolean[],
  fits: Fit[]
): { slot: number; song?: string } | 'end' | null {
  if (fits.some((f) => f.start === start)) return null
  const chain = chainOf(song)
  if (start < 0 || start + chain.length > SETUP_COUNT) return 'end'
  const layout = layoutOf(state)
  const owner = new Map(Object.values(state.setups).map((s) => [s.home, s.id]))
  for (let slot = start; slot < start + chain.length; slot++) {
    const p = layout.get(slot)
    if (p?.song && p.song !== song.id) return { slot, song: p.song }
    const own = owner.get(slot)
    if (own === undefined ? !free[slot] : !chain.includes(own)) return { slot }
  }
  return 'end'
}

/** Slots whose pedal leads to `slot`, apart from itself. */
export function leadingTo(slot: number, recordAt: RecordAt): number[] {
  return Array.from({ length: SETUP_COUNT }, (_, i) => i).filter(
    (i) => i !== slot && pedalTarget(recordAt(i)) === slot
  )
}
