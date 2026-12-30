/**
 * What the foot switch does in a setup. The editor's own firmware reads this from two bytes that
 * Kawai leaves unused: 127 in every setup. See tools/firmware/asm/role.s and display.s. Up to
 * V2.15 Editor 6, it only matters with SYSTEM > Foot SW > Setup+, and "own" is not known.
 */
import { SETUP_COUNT, setName } from './sysex'

export const PEDAL_OFFSETS = [78, 79] as const
const [HIGH, LOW] = PEDAL_OFFSETS
const UNUSED = 127
const OWN = 2

/**
 * A slot: the pedal goes there. "own": it never changes the setup, but sends its control change or
 * acts as the SW button. null: as SYSTEM > Foot SW says (with Setup+, to the next slot).
 */
export type PedalRole = number | 'own' | null

export const pedalRole = (record: Uint8Array): PedalRole =>
  record[HIGH] < SETUP_COUNT / 128
    ? record[HIGH] * 128 + record[LOW]
    : record[HIGH] === OWN
      ? 'own'
      : null

/** The slot the pedal goes to, null if the setup names none. */
export function pedalTarget(record: Uint8Array): number | null {
  const role = pedalRole(record)
  return role === 'own' ? null : role
}

/** Changes `record`. */
export function setPedalRole(record: Uint8Array, role: PedalRole): void {
  if (typeof role === 'number') {
    if (!(Number.isInteger(role) && role >= 0 && role < SETUP_COUNT))
      throw new Error(`${role} is not a slot`)
    record[HIGH] = role >> 7
    record[LOW] = role & 127
  } else {
    record[HIGH] = role === 'own' ? OWN : UNUSED
    record[LOW] = UNUSED
  }
}

/** A copy with the two things that belong to a slot rather than to a setup stored in several. */
export function forSlot(record: Uint8Array, name: string, pedal: PedalRole): Uint8Array {
  const out = record.slice()
  setName(out, name)
  setPedalRole(out, pedal)
  return out
}
