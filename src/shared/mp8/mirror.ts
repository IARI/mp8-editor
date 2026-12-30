/** Editing a zone's internal and MIDI-out part as one value ("mirrored"). */
import { SECTIONS, field, readField, type FieldDef, type SectionDef } from './layout'
import { writeLinkedField } from './edit'

export type Part = 'int' | 'ext'

export const sectionOf = (zone: number, part: Part): SectionDef =>
  SECTIONS[part === 'int' ? zone - 1 : zone + 3]
export const otherPart = (part: Part): Part => (part === 'int' ? 'ext' : 'int')

/** A field's value without the undefined bits of its byte. */
export function partValue(rec: Uint8Array, zone: number, part: Part, key: string): number {
  const s = sectionOf(zone, part)
  const f = field(s, key)
  const v = readField(rec, s, f)
  return f.bit0 ? v & 1 : v
}

/**
 * Whether both parts say the same. The damper pedal has a "Hold" that only internal sounds know;
 * for MIDI out that is simply on.
 */
export function sameParts(rec: Uint8Array, zone: number, key: string): boolean {
  const i = partValue(rec, zone, 'int', key)
  const e = partValue(rec, zone, 'ext', key)
  return key === 'damperSw' ? !i === !e : i === e
}

const holds = (f: FieldDef, v: number): boolean =>
  f.special?.[v] !== undefined || (v >= f.min && v <= f.max)

/** False if the other part can't take this value (MIDI out bends up to 12, internal up to 7). */
export function canMirror(zone: number, part: Part, key: string, value: number): boolean {
  return key === 'damperSw' || holds(field(sectionOf(zone, otherPart(part)), key), value)
}

/** Writes a value to `part`, and its equivalent to the other part. */
export function writeMirrored(
  rec: Uint8Array,
  zone: number,
  part: Part,
  key: string,
  value: number
): void {
  for (const p of [part, otherPart(part)]) {
    let v = value
    if (key === 'damperSw' && p !== part) {
      const now = partValue(rec, zone, p, key)
      // An internal "Hold" stays when MIDI out is on.
      v = !value ? 0 : p === 'int' ? now || 1 : 1
    }
    const s = sectionOf(zone, p)
    writeLinkedField(rec, s, field(s, key), v)
  }
}
