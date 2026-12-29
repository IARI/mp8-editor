/**
 * Where the foot switch goes from a setup (SYSTEM > Foot SW > Setup+). The editor's own firmware
 * (V2.15Z or later) reads this from two bytes that Kawai leaves unused: 127 in every setup. See
 * tools/firmware/asm/pedal-target.s.
 */
import { SETUP_COUNT, setName } from './sysex'

export const PEDAL_OFFSETS = [78, 79] as const
const [HIGH, LOW] = PEDAL_OFFSETS
const UNUSED = 127

/** The slot the pedal goes to; null: the next slot, as with Kawai's firmware. */
export const pedalTarget = (record: Uint8Array): number | null =>
  record[HIGH] < SETUP_COUNT / 128 ? record[HIGH] * 128 + record[LOW] : null

/** Changes `record`. */
export function setPedalTarget(record: Uint8Array, slot: number | null): void {
  if (slot !== null && !(Number.isInteger(slot) && slot >= 0 && slot < SETUP_COUNT))
    throw new Error(`${slot} is not a slot`)
  record[HIGH] = slot === null ? UNUSED : slot >> 7
  record[LOW] = slot === null ? UNUSED : slot & 127
}

/** A copy with the two things that belong to a slot rather than to a setup stored in several. */
export function forSlot(record: Uint8Array, name: string, target: number | null): Uint8Array {
  const out = record.slice()
  setName(out, name)
  setPedalTarget(out, target)
  return out
}
