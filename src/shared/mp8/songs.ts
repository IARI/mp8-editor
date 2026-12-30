/**
 * Pedal songs: a song is a sequence of setups that sit in consecutive slots, because with Kawai's
 * firmware the foot switch ("Setup+") can only step to the next slot. A setup that occurs more than once
 * is stored in several slots; these copies are linked and always hold the same data, apart from
 * the name, which can carry the part number, and where the pedal goes next.
 *
 * Everything here is pure. State objects are treated as immutable.
 */
import { forSlot, pedalRole, type PedalRole } from './pedal'
import { NAME_LENGTH, RECORD_SIZE, SETUP_COUNT, getName } from './sysex'

/** A setup used by at least one song. */
export interface LinkedSetup {
  id: string
  /** Name without a part number. */
  name: string
  /** The slot it had before it joined a song, which it gets back afterwards. Null: variant. */
  home: number | null
  /** What the pedal did in that slot, while a song decides it instead. */
  pedal?: PedalRole
}

export interface Song {
  id: string
  name: string
  /** Setup ids in playing order. */
  steps: string[]
  /** Prefix the names on the MP8 display with the part number. */
  tag: boolean
  /** Store the last part twice, so one pedal press too many changes nothing. */
  guard: boolean
  /** The pedal goes from the last part back to the first (needs the editor's own firmware). */
  loop?: boolean
  /** First slot; null only while the song has no parts. */
  start: number | null
  /** The user picked `start`. */
  pinned: boolean
}

export interface SongState {
  setups: Record<string, LinkedSetup>
  songs: Song[]
  /** What was in the slots that songs took over (factory templates), to put back later. */
  backup: Record<number, number[]>
}

/** Not part of the undo history: facts about what has been written to the MP8. */
export interface SongMeta {
  /** Setup data as last written (or as it was when it joined a song). */
  bases: Record<string, number[]>
  /** Songs whose position is on the MP8, so it must not move without asking. */
  written: Record<string, boolean>
}

/** Contents of songs.json. */
export interface SongsFile {
  version: 1
  state: SongState
  meta: SongMeta
  /** Current data of every linked setup. */
  records: Record<string, number[]>
}

export interface Placement {
  setup: string
  /** Name stored in this slot. */
  name: string
  /** Undefined for the linked copy in a setup's own slot, outside of any song. */
  song?: string
  step?: number
  guard?: boolean
  /** Slots of songs: where the pedal goes, null if the song ends here. */
  pedal?: number | null
}

export const emptySongs = (): SongState => ({ setups: {}, songs: [], backup: {} })

export function partName(name: string, step: number, tag: boolean): string {
  return (tag ? `${step + 1} ${name}` : name).slice(0, NAME_LENGTH).trimEnd()
}

/** Setup ids by slot, relative to the song's start. */
export function chainOf(song: Song): string[] {
  const last = song.steps.at(-1)
  return song.guard && !song.loop && last ? [...song.steps, last] : song.steps
}

/** Every slot the songs determine: their parts plus the setups' own slots. */
export function layoutOf(state: SongState): Map<number, Placement> {
  const out = new Map<number, Placement>()
  for (const song of state.songs) {
    if (song.start === null) continue
    const chain = chainOf(song)
    chain.forEach((setup, i) => {
      const guard = i >= song.steps.length
      const step = guard ? song.steps.length - 1 : i
      out.set(song.start! + i, {
        setup,
        name: partName(state.setups[setup].name, step, song.tag),
        song: song.id,
        step,
        guard,
        // Named even though it is the next slot, so that it works whatever SYSTEM > Foot SW says.
        pedal: i < chain.length - 1 ? song.start! + i + 1 : song.loop ? song.start : null
      })
    })
  }
  for (const s of Object.values(state.setups))
    if (s.home !== null && !out.has(s.home)) out.set(s.home, { setup: s.id, name: s.name })
  return out
}

export function slotsOf(layout: Map<number, Placement>, setup: string): number[] {
  return [...layout]
    .filter(([, p]) => p.setup === setup)
    .map(([slot]) => slot)
    .sort((a, b) => a - b)
}

/** The slot that stands for a linked setup in the editor. */
export function mainSlot(
  state: SongState,
  layout: Map<number, Placement>,
  setup: string
): number | null {
  const home = state.setups[setup]?.home ?? null
  if (home !== null && layout.get(home)?.setup === setup) return home
  return slotsOf(layout, setup)[0] ?? null
}

/** Drops setups no song uses any more. */
export function dropUnused(state: SongState): SongState {
  const used = new Set(state.songs.flatMap((s) => s.steps))
  const setups = Object.fromEntries(Object.entries(state.setups).filter(([id]) => used.has(id)))
  return { ...state, setups }
}

// ------------------------------------------------------------------ free slots

/** Factory MIDI templates, which the MP8 ships many identical copies of. */
const TEMPLATE_NAME = /^(\dCH MIDImaster|\d MIDI Zones|MidiLayer\/Splt)$/

/**
 * Slots a song may take over: untouched factory templates of which another identical copy exists.
 * Everything else counts as somebody's setup, even if it is a duplicate.
 */
export function freeSlots(state: SongState, recordAt: (slot: number) => Uint8Array): boolean[] {
  const homes = new Set(Object.values(state.setups).map((s) => s.home))
  const count = new Map<string, number>()
  const keys = Array.from({ length: SETUP_COUNT }, (_, slot) => {
    if (homes.has(slot)) return null
    const record = state.backup[slot] ? Uint8Array.from(state.backup[slot]) : recordAt(slot)
    if (!TEMPLATE_NAME.test(getName(record))) return null
    const key = record.join()
    count.set(key, (count.get(key) ?? 0) + 1)
    return key
  })
  return keys.map((k) => k !== null && count.get(k)! > 1)
}

export function longestRun(free: boolean[]): number {
  let run = 0
  let max = 0
  for (const f of free) {
    run = f ? run + 1 : 0
    max = Math.max(max, run)
  }
  return max
}

export interface Fit {
  start: number
  /** Slots that hold something else today. */
  changes: number
}

/**
 * Possible positions for a song of `next`, best first. A slot is usable when it is free, or when
 * it belongs to a setup of this very song (whose data then lives on in the song).
 * `free` must come from the state before the change, so that slots of setups that are just
 * leaving the song are not mistaken for free ones.
 */
export function findFits(prev: SongState, next: SongState, songId: string, free: boolean[]): Fit[] {
  const song = next.songs.find((s) => s.id === songId)
  if (!song || !song.steps.length) return []
  const chain = chainOf(song)
  const inSong = new Set(chain)
  const owner = new Map<number, string>()
  for (const s of [...Object.values(prev.setups), ...Object.values(next.setups)])
    if (s.home !== null) owner.set(s.home, s.id)
  const taken = new Set<number>()
  for (const [slot, p] of layoutOf(next)) if (p.song && p.song !== songId) taken.add(slot)

  const anchor = next.setups[chain[0]].home ?? 0
  const fits: (Fit & { score: number })[] = []
  for (let start = 0; start + chain.length <= SETUP_COUNT; start++) {
    let changes = 0
    const ok = chain.every((setup, i) => {
      const slot = start + i
      const own = owner.get(slot)
      if (own !== setup) changes++
      return !taken.has(slot) && (own !== undefined ? inSong.has(own) : free[slot])
    })
    if (ok)
      fits.push({
        start,
        changes,
        // Fewest changes, then a start on an "A" button, then close to where the setup is now.
        score: changes * 10 + (start % 4 ? 1 : 0) + Math.abs(start - anchor) / 300
      })
  }
  return fits.sort((a, b) => a.score - b.score).map(({ start, changes }) => ({ start, changes }))
}

// ------------------------------------------------------------------ applying a change

/** Current data of a linked setup, read from one of its slots. */
export function contentOf(
  state: SongState,
  setup: string,
  recordAt: (slot: number) => Uint8Array
): Uint8Array | null {
  const slot = mainSlot(state, layoutOf(state), setup)
  return slot === null ? null : recordAt(slot)
}

/**
 * Works out what every affected slot must hold when going from `prev` to `next`, and the backups
 * `next` needs. `contents` supplies data for setups that `prev` doesn't know (variants).
 */
export function planChange(
  prev: SongState,
  next: SongState,
  recordAt: (slot: number) => Uint8Array,
  contents: Record<string, Uint8Array> = {}
): { state: SongState; records: Map<number, Uint8Array> } {
  const before = layoutOf(prev)
  const after = layoutOf(next)
  const data = (id: string): Uint8Array => {
    const known = contents[id] ?? contentOf(prev, id, recordAt)
    if (known) return known
    const home = next.setups[id]?.home ?? null
    if (home === null) throw new Error(`No data for setup ${id}`)
    return recordAt(home)
  }
  const homes = new Map<number, LinkedSetup>()
  for (const s of [...Object.values(next.setups), ...Object.values(prev.setups)])
    if (s.home !== null) homes.set(s.home, s)

  // Outside of songs, a slot keeps the pedal role the user gave it, and gets it back afterwards.
  const ownRole = (slot: number): PedalRole =>
    before.get(slot)?.song ? (homes.get(slot)?.pedal ?? null) : pedalRole(recordAt(slot))
  const setups = Object.fromEntries(
    Object.values(next.setups).map((s) => [
      s.id,
      s.home === null ? s : { ...s, pedal: ownRole(s.home) }
    ])
  )

  const records = new Map<number, Uint8Array>()
  const backup: Record<number, number[]> = {}
  for (const [slot, p] of after) {
    records.set(slot, forSlot(data(p.setup), p.name, p.song ? (p.pedal ?? null) : ownRole(slot)))
    if (!homes.has(slot)) backup[slot] = prev.backup[slot] ?? Array.from(recordAt(slot))
  }
  for (const slot of before.keys()) {
    if (after.has(slot)) continue
    const own = homes.get(slot)
    if (own) records.set(slot, forSlot(data(own.id), own.name, ownRole(slot)))
    else if (prev.backup[slot]) records.set(slot, Uint8Array.from(prev.backup[slot]))
  }
  return { state: { ...next, setups, backup }, records }
}

// ------------------------------------------------------------------ file

const isRecord = (r: unknown): boolean =>
  Array.isArray(r) &&
  r.length === RECORD_SIZE &&
  r.every((b) => Number.isInteger(b) && b >= 0 && b <= 127)
const isSlot = (n: unknown): boolean =>
  Number.isInteger(n) && (n as number) >= 0 && (n as number) < SETUP_COUNT

/** Checks a parsed songs.json; throws when anything is off, so bad data never reaches a slot. */
export function checkSongsFile(raw: unknown): SongsFile {
  const f = raw as SongsFile
  const fail = (what: string): never => {
    throw new Error(`songs.json: ${what}`)
  }
  if (f?.version !== 1) fail('unknown version')
  if (!f.state?.setups || !Array.isArray(f.state.songs) || !f.state.backup) fail('incomplete')
  if (!f.meta?.bases || !f.meta.written || !f.records) fail('incomplete')
  for (const [id, s] of Object.entries(f.state.setups)) {
    if (s.id !== id || typeof s.name !== 'string') fail('invalid setup')
    if (s.home !== null && !isSlot(s.home)) fail('invalid slot')
    if (s.pedal != null && s.pedal !== 'own' && !isSlot(s.pedal)) fail('invalid pedal target')
    if (!isRecord(f.records[id])) fail(`no data for "${s.name}"`)
  }
  for (const r of [...Object.values(f.state.backup), ...Object.values(f.meta.bases)])
    if (!isRecord(r)) fail('invalid setup data')
  const used = new Set<number>()
  for (const song of f.state.songs) {
    if (!Array.isArray(song.steps) || song.steps.some((id) => !f.state.setups[id]))
      fail('unknown setup in a song')
    if (!song.steps.length) continue
    chainOf(song).forEach((_, i) => {
      const slot = (song.start ?? -1) + i
      if (!isSlot(slot) || used.has(slot)) fail('invalid song position')
      used.add(slot)
    })
  }
  return f
}
