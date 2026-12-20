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
  choices: Record<number, ConflictChoice> = {}
): MergeResult {
  if ([base, source, target].some((r) => r.length !== RECORD_SIZE))
    throw new Error('Records must be 432 bytes')
  const record = target.slice()
  const applied: number[] = []
  const kept: number[] = []
  const conflicts: MergeConflict[] = []
  for (let i = 0; i < RECORD_SIZE; i++) {
    const isName = i >= NAME_OFFSET && i < NAME_OFFSET + NAME_LENGTH
    const sourceChanged = source[i] !== base[i]
    const targetChanged = target[i] !== base[i]
    if (isName) {
      if (targetChanged) kept.push(i)
      continue
    }
    if (sourceChanged && !targetChanged) {
      record[i] = source[i]
      applied.push(i)
    } else if (sourceChanged && targetChanged && source[i] !== target[i]) {
      conflicts.push({ offset: i, base: base[i], source: source[i], target: target[i] })
      if (choices[i] === 'source') record[i] = source[i]
    } else if (targetChanged) kept.push(i)
  }
  return { record, applied, kept, conflicts }
}
