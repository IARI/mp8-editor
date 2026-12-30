/** Edits by field name, with readable values. Used by the editor and by the agent interface. */
import { getName, parseDump, RECORD_SIZE, SETUP_COUNT, slotLabel, DumpError } from './sysex'
import {
  GLOBAL_SECTION,
  field as fieldOf,
  formatValue,
  parseNote,
  rangePartner,
  readField,
  sectionById,
  writeField,
  zoneStateBytes,
  type FieldDef,
  type SectionDef
} from './layout'
import { setPedalRole, type PedalRole } from './pedal'
import { SOUND_NAMES, soundAt, soundLabel } from './sounds'

/** Writes a field and keeps its key range valid: one end pushed past the other drags it along. */
export function writeLinkedField(
  rec: Uint8Array,
  section: SectionDef,
  f: FieldDef,
  value: number
): void {
  writeField(rec, section, f, value)
  const offset = section.base + f.rel
  const pair = rangePartner(offset)
  if (!pair) return
  const v = rec[offset]
  if (pair.isLo ? rec[pair.partner] < v : rec[pair.partner] > v) rec[pair.partner] = v
}

/** Accepts "6-8-C" or an index (0-255). */
export function parseSlot(slot: string | number): number {
  const text = String(slot).trim()
  const m = /^([1-8])-([1-8])-([A-D])$/i.exec(text)
  if (m)
    return (Number(m[1]) - 1) * 32 + (Number(m[2]) - 1) * 4 + 'ABCD'.indexOf(m[3].toUpperCase())
  if (/^\d+$/.test(text) && Number(text) < SETUP_COUNT) return Number(text)
  throw new Error(`"${slot}" is not a slot: use a label from 1-1-A to 8-8-D, or an index 0-255`)
}

/**
 * Raw byte value for a number or a readable text ("C4", "On", "+3", "L20", an option name).
 * Unlike the controls in the UI this never clamps: a value that doesn't fit is an error.
 */
export function parseValue(f: FieldDef, value: number | string | boolean): number {
  const bad = (): never => {
    const accepts = f.options ? `one of: ${f.options.join(', ')}` : `${f.min}-${f.max}`
    throw new Error(`"${value}" is not valid for ${f.key} (${accepts})`)
  }
  const text = String(value).trim()
  const lower = text.toLowerCase()
  const named = (names: string[]): number => names.findIndex((n) => n.toLowerCase() === lower)
  const markers = Object.entries(f.special ?? {})
  const marker = markers.find(([, name]) => name.toLowerCase() === lower)

  let v = NaN
  if (typeof value === 'boolean') v = f.format === 'bool' || f.bit0 ? Number(value) : NaN
  else if (marker) v = Number(marker[0])
  else if (f.options && named(f.options) >= 0) v = named(f.options)
  else if (f.format === 'note') v = parseNote(text) ?? NaN
  else if (f.format === 'bool' && /^(on|off)$/.test(lower)) v = Number(lower === 'on')
  else if (f.format === 'centered' && /^[+-]\d+$/.test(text)) v = 64 + Number(text)
  else if (f.format === 'pan' && lower === 'c') v = 64
  else if (f.format === 'pan' && /^[lr]\d+$/.test(lower))
    v = 64 + Number(lower.slice(1)) * (lower[0] === 'l' ? -1 : 1)
  else if (/^\d+$/.test(text)) v = Number(text)

  if (!Number.isInteger(v)) return bad()
  if (f.special?.[v] === undefined && (v < f.min || v > f.max)) return bad()
  return v
}

function findSound(name: string): number {
  const hits = SOUND_NAMES.flatMap((n, i) => (n.toLowerCase() === name.toLowerCase() ? [i] : []))
  if (hits.length !== 1) throw new Error(`${hits.length || 'No'} internal sounds named "${name}"`)
  return hits[0]
}

/** Sets a field given as "<section>.<key>", e.g. "int1.volume", "ext2.keyLo", "global.mode1". */
export function applyField(
  rec: Uint8Array,
  path: string,
  value: number | string | boolean
): { label: string } {
  const [sectionId, key, ...rest] = path.split('.')
  if (!key || rest.length) throw new Error(`"${path}" is not a field: use "<section>.<key>"`)
  if (path === 'global.pedalTarget') {
    const word = String(value).toLowerCase()
    const role: PedalRole =
      word === 'own' ? 'own' : /^(system|next)/.test(word) ? null : parseSlot(value as string)
    setPedalRole(rec, role)
    return {
      label:
        role === null
          ? 'Pedal does what SYSTEM says'
          : role === 'own'
            ? 'Pedal never changes the setup'
            : `Pedal goes to → ${slotLabel(role)}`
    }
  }
  const section = sectionById(sectionId)
  const f = fieldOf(section, key)
  const label = section.id === 'global' ? f.label : `${section.label} · ${f.label}`

  if (section.id !== 'global' && key === 'on')
    throw new Error(
      `${path} follows from the zone: set global.zoneOn${section.zone} / global.mode${section.zone}`
    )
  if (key === 'sound' && typeof value === 'string' && !/^\d+$/.test(value.trim())) {
    const id = soundAt(findSound(value.trim()))
    writeField(rec, section, fieldOf(section, 'soundBank'), id.bank)
    writeField(rec, section, f, id.number)
    return { label: `${label} → ${soundLabel(id.bank, id.number)}` }
  }
  const v = parseValue(f, value)
  const zone = /^(mode|zoneOn)([1-4])$/.exec(key)
  if (section.id === 'global' && zone) {
    const z = Number(zone[2])
    const now = (k: string): number => readField(rec, section, fieldOf(GLOBAL_SECTION, `${k}${z}`))
    const bytes = zoneStateBytes(
      z,
      zone[1] === 'mode' ? v : now('mode'),
      zone[1] === 'zoneOn' ? v : now('zoneOn')
    )
    for (const [o, b] of Object.entries(bytes)) rec[Number(o)] = b
  } else writeLinkedField(rec, section, f, v)
  return { label: `${label} → ${formatValue(f, v)}` }
}

/** Sets raw bytes; unlike `Uint8Array` assignment, anything out of range is an error. */
export function applyBytes(rec: Uint8Array, bytes: Record<string, number>): void {
  for (const [key, v] of Object.entries(bytes)) {
    const offset = Number(key)
    if (!Number.isInteger(offset) || offset < 0 || offset >= RECORD_SIZE)
      throw new Error(`Byte offset ${key} is not within 0-${RECORD_SIZE - 1}`)
    if (!Number.isInteger(v) || v < 0 || v > 127) throw new Error(`Byte value ${v} is not 0-127`)
    rec[offset] = v
  }
}

export function parseHex(hex: string): Uint8Array {
  const digits = hex.replace(/[\s,]|0x/gi, '')
  if (!digits || digits.length % 2 || /[^\da-f]/i.test(digits)) throw new Error('Invalid hex data')
  return Uint8Array.from(digits.match(/../g)!, (b) => parseInt(b, 16))
}

export const toHex = (bytes: ArrayLike<number>): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ')

/** One setup out of a dump; a Dump All needs the slot. */
export function setupFromDump(
  bytes: Uint8Array,
  slot: number | null
): { record: Uint8Array; label: string } {
  const dump = parseDump(bytes)
  if (dump.kind === 'sounds') throw new DumpError('This is a sound dump; it holds no setups')
  if (dump.kind === 'all' && slot === null)
    throw new DumpError('This is a Dump All: say which slot of it you mean')
  const record = dump.records[dump.kind === 'all' ? slot! : 0]
  const at = dump.kind === 'all' ? `${slotLabel(slot!)} ` : ''
  return { record, label: `${at}${getName(record)}` }
}
