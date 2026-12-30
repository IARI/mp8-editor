/**
 * Moving setups between slots. Pedal targets name slots, so everything that leads to a setup has to
 * follow it to its new place. Pure, like songs.ts: works out the new contents, changes nothing.
 */
import { forSlot, pedalRole, pedalTarget, setPedalRole, type PedalRole } from './pedal'
import {
  chainOf,
  contentOf,
  dropUnused,
  layoutOf,
  planChange,
  type Fit,
  type LinkedSetup,
  type Song,
  type SongState
} from './songs'
import { SETUP_COUNT, diffOffsets, getName } from './sysex'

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
  setPedalRole(out, to)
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
    if (typeof s.pedal === 'number') next.pedal = moved.get(s.pedal) ?? s.pedal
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

// ------------------------------------------------------------------ into and out of songs

const patchSetup = (state: SongState, id: string, change: Partial<LinkedSetup>): SongState => ({
  ...state,
  setups: { ...state.setups, [id]: { ...state.setups[id], ...change } }
})

function setStep(state: SongState, songId: string, step: number, setup: string): SongState {
  const songs = state.songs.map((s) =>
    s.id === songId ? { ...s, steps: s.steps.map((id, i) => (i === step ? setup : id)) } : s
  )
  return { ...state, songs }
}

/**
 * Gives setups whose own slot was taken another one: a part of a song that shows them. If that is
 * the own slot of a setup hidden behind it, that one moves on in turn, to a part that shows it.
 */
function rehome(state: SongState, ids: string[]): SongState {
  let next = state
  const parts = [...layoutOf(state)].filter(([, p]) => p.song && !p.guard)
  const queue = [...ids]
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    const own = parts.filter(([, p]) => p.setup === id).map(([slot]) => slot)
    const ownerOf = (slot: number): LinkedSetup | undefined =>
      Object.values(next.setups).find((s) => s.home === slot)
    const slot = own.find((x) => !ownerOf(x)) ?? own[0]
    if (slot === undefined) continue
    const hidden = ownerOf(slot)
    if (hidden) {
      next = patchSetup(next, hidden.id, { home: null })
      queue.push(hidden.id)
    }
    next = patchSetup(next, id, { home: slot })
  }
  return next
}

/**
 * Gives the setups that now sit in these slots their own slot there, unless they have one
 * elsewhere. A slot can also be the own slot of a setup that a song hides; that one moves on to a
 * part where it can be seen, so that no slot ever has two owners.
 */
function settle(state: SongState, now: ReadonlyMap<number, string>): SongState {
  let next = state
  const owners = Object.values(state.setups).filter((s) => s.home !== null && now.has(s.home))
  const sitting = new Set(now.values())
  for (const s of owners) next = patchSetup(next, s.id, { home: null })
  for (const [slot, id] of now)
    if (next.setups[id]?.home === null) next = patchSetup(next, id, { home: slot })
  return rehome(
    next,
    owners.filter((s) => !sitting.has(s.id)).map((s) => s.id)
  )
}

/**
 * New contents of all slots after songs changed what they hold, while every song stays where it
 * is. `data` has the setups that `prev` doesn't know, `plain` the slots that belong to no song.
 */
function rebuild(
  prev: SongState,
  next: SongState,
  recordAt: RecordAt,
  data: Record<string, Uint8Array>,
  plain: ReadonlyMap<number, Uint8Array>,
  moved: Map<number, number>
): Arrangement {
  const before = layoutOf(prev)
  const contents = new Map<string, Uint8Array>()
  const content = (id: string): Uint8Array => {
    if (!contents.has(id)) contents.set(id, data[id] ?? contentOf(prev, id, recordAt)!)
    return contents.get(id)!
  }
  /** What the pedal did in a setup's own slot, which a song may hide. */
  const ownRole = (id: string): PedalRole => {
    const s = prev.setups[id]
    const role =
      !s || (s.home !== null && !before.get(s.home)?.song)
        ? pedalRole(s ? recordAt(s.home!) : content(id))
        : (s.pedal ?? null)
    return typeof role === 'number' ? (moved.get(role) ?? role) : role
  }
  const setups = Object.fromEntries(
    Object.values(next.setups).map((s) => [
      s.id,
      s.home === null ? s : { ...s, pedal: ownRole(s.id) }
    ])
  )
  const state = remapState({ ...next, setups }, moved, false)
  const layout = layoutOf(state)
  const owned = new Set(Object.values(setups).map((s) => s.home))
  const backup: Record<number, number[]> = {}
  const records = new Map<number, Uint8Array>()
  for (let slot = 0; slot < SETUP_COUNT; slot++) {
    const p = layout.get(slot)
    const record = !p
      ? remap(plain.get(slot) ?? recordAt(slot), moved)
      : forSlot(content(p.setup), p.name, p.song ? (p.pedal ?? null) : ownRole(p.setup))
    if (diffOffsets(record, recordAt(slot)).length) records.set(slot, record)
    // What the slot gets back when the song leaves it: what was there, or else what it holds.
    if (p?.song && !owned.has(slot))
      backup[slot] =
        state.backup[slot] ??
        Array.from(forSlot(content(p.setup), state.setups[p.setup].name, null))
  }
  return { state: { ...state, backup }, records, moved }
}

/** Overwrites a linked copy outside of the songs. Its setup lives on in a song, at `stays`. */
export function overwriteCopy(
  state: SongState,
  slot: number,
  record: Uint8Array,
  recordAt: RecordAt
): Arrangement & { stays: number } {
  const id = layoutOf(state).get(slot)!.setup
  const next = rehome(patchSetup(state, id, { home: null }), [id])
  const stays = next.setups[id].home!
  return { ...rebuild(state, next, recordAt, {}, new Map([[slot, record]]), new Map()), stays }
}

/**
 * Puts a new setup into the song part at `slot`. `stays` is where the setup that was there can
 * still be found, null if this was the only place.
 */
export function overwritePart(
  state: SongState,
  slot: number,
  id: string,
  record: Uint8Array,
  recordAt: RecordAt
): Arrangement & { stays: number | null } {
  const place = layoutOf(state).get(slot)!
  let next = setStep(state, place.song!, place.step!, id)
  next = { ...next, setups: { ...next.setups, [id]: { id, name: getName(record), home: null } } }
  next = settle(dropUnused(next), new Map([[slot, id]]))
  const rest = [...layoutOf(state)].filter(([s, p]) => p.setup === place.setup && s !== slot)
  const stays = rest.find(([, p]) => !p.guard)?.[0] ?? null
  return { ...rebuild(state, next, recordAt, { [id]: record }, new Map(), new Map()), stays }
}

/**
 * Two setups change places, at least one of them a part of a song (not both of the same one). The
 * songs stay where they are. `id` is for a setup that joins a song for the first time.
 */
export function swapWithPart(
  state: SongState,
  a: number,
  b: number,
  id: string,
  recordAt: RecordAt
): Arrangement {
  const layout = layoutOf(state)
  const moved = new Map([
    [a, b],
    [b, a]
  ])
  const data: Record<string, Uint8Array> = {}
  let next = state
  const setupAt = (slot: number): string => {
    const known = layout.get(slot)?.setup
    if (known) return known
    data[id] = recordAt(slot)
    next = {
      ...next,
      setups: { ...next.setups, [id]: { id, name: getName(data[id]), home: slot } }
    }
    return id
  }
  const [atA, atB] = [setupAt(a), setupAt(b)]
  for (const [slot, setup] of [
    [a, atB],
    [b, atA]
  ] as const) {
    const p = layout.get(slot)
    if (p?.song) next = setStep(next, p.song, p.step!, setup)
  }
  const plain = new Map<number, Uint8Array>()
  const all = next
  next = settle(
    dropUnused(next),
    new Map([
      [a, atB],
      [b, atA]
    ])
  )
  for (const [slot, setup] of [
    [a, atB],
    [b, atA]
  ] as const) {
    if (layout.get(slot)?.song || next.setups[setup]?.home === slot) continue
    // It is in no song any more, or its own slot is elsewhere: from now on it stands on its own.
    const { name, pedal } = all.setups[setup]
    const record = data[setup] ?? contentOf(state, setup, recordAt)!
    plain.set(slot, forSlot(record, name, setup === id ? pedalRole(record) : (pedal ?? null)))
  }
  return rebuild(state, next, recordAt, data, plain, moved)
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
