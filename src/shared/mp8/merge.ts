import { NAME_LENGTH, NAME_OFFSET, RECORD_SIZE } from './sysex'

export interface MergeConflict {
  offset: number
  base: number
  source: number
  target: number
}

export interface MergeResult {
  record: Uint8Array
  /** Offsets where the source's edit was carried over into the target. */
  applied: number[]
  /** Offsets where the target differs from the base and keeps its own value. */
  kept: number[]
  /** Offsets changed differently in source and target; the target's value is kept by default. */
  conflicts: MergeConflict[]
}

export type ConflictChoice = 'target' | 'source'

/**
 * Three-way merge of setup records: apply what changed from `base` to `source` onto `target`,
 * keeping everything that makes `target` different from `base`.
 *
 * Example: base = stored Afrika, source = edited Afrika, target = Afrika Solo.
 * The setup name is never carried over.
 */
export function mergeSetup(
  base: Uint8Array,
  source: Uint8Array,
  target: Uint8Array,
  choices: Record<number, ConflictChoice> = {},
  /** Maps an offset to all offsets of its unit (e.g. program + bank bytes). */
  unitOf: (offset: number) => number[] = (o) => [o]
): MergeResult {
  if ([base, source, target].some((r) => r.length !== RECORD_SIZE))
    throw new Error('Records must be 432 bytes')
  const record = target.slice()
  const applied: number[] = []
  const kept: number[] = []
  const conflicts: MergeConflict[] = []
  const done = new Set<number>()
  for (let i = 0; i < RECORD_SIZE; i++) {
    if (done.has(i)) continue
    const isName = i >= NAME_OFFSET && i < NAME_OFFSET + NAME_LENGTH
    if (isName) {
      if (target[i] !== base[i]) kept.push(i)
      continue
    }
    // A unit (one or more bytes that only make sense together) is merged as a whole.
    const unit = unitOf(i).filter((o) => o >= 0 && o < RECORD_SIZE)
    unit.forEach((o) => done.add(o))
    const sourceChanged = unit.some((o) => source[o] !== base[o])
    const targetChanged = unit.some((o) => target[o] !== base[o])
    const same = unit.every((o) => source[o] === target[o])
    if (sourceChanged && !targetChanged) {
      for (const o of unit) {
        record[o] = source[o]
        if (source[o] !== base[o]) applied.push(o)
      }
    } else if (sourceChanged && targetChanged && !same) {
      // Report the unit under its first offset; choosing applies to the whole unit.
      const head = unit[0]
      conflicts.push({ offset: head, base: base[head], source: source[head], target: target[head] })
      if (choices[head] === 'source') for (const o of unit) record[o] = source[o]
    } else if (targetChanged) for (const o of unit) if (target[o] !== base[o]) kept.push(o)
  }
  return { record, applied, kept, conflicts }
}
