/**
 * Byte map of one 432-byte MP8 setup record (firmware 1.30).
 *
 * Each of the 4 zones has an INTERNAL section (plays MP8 sounds) and an EXTERNAL section (sends
 * MIDI). Offsets are relative to the section's sound/program byte P.
 *
 * "verified" fields were matched against the CC / program / RPN messages the MP8 transmits for
 * its external sections when a setup is loaded. "inferred" fields sit at the same relative
 * position in the internal sections and behave alike, but have not been confirmed one by one.
 */

export type SectionKind = 'internal' | 'external'
export type FieldFormat =
  | 'level'
  | 'raw'
  | 'note'
  | 'centered'
  | 'pan'
  | 'bend'
  | 'channel'
  | 'program'
  | 'sound'
  | 'bool'
  | 'zone'
export type Confidence = 'verified' | 'inferred'
export type FieldGroup = 'state' | 'source' | 'range' | 'mix' | 'control' | 'hidden'

export interface FieldDef {
  key: string
  label: string
  /** Offset relative to the section's base byte. */
  rel: number
  min: number
  max: number
  format: FieldFormat
  group: FieldGroup
  confidence: Confidence
  /** Value the control resets to (double-click / Backspace). */
  def?: number
  /** Shown as the field's tooltip. */
  hint?: string
}

export interface SectionDef {
  id: string
  zone: number
  kind: SectionKind
  label: string
  /** Absolute record offset of the sound (internal) or program (external) byte. */
  base: number
  fields: FieldDef[]
  /** Absolute [start, end) range of the section's bytes, for the hex view. */
  span: [number, number]
}

const ON_HINT =
  'Section on/off. Confirmed by the factory setups (e.g. "1CH MIDImaster" has only MIDI zone 1 on) and by Afrika Solo muting zones 1-2.'

const internalFields: FieldDef[] = [
  {
    key: 'on',
    label: 'On',
    rel: 5,
    min: 0,
    max: 1,
    format: 'bool',
    group: 'state',
    confidence: 'inferred',
    hint: ON_HINT
  },
  {
    key: 'soundBank',
    label: 'Sound bank',
    rel: -1,
    min: 0,
    max: 2,
    format: 'raw',
    group: 'hidden',
    confidence: 'inferred',
    hint: 'High part of the sound ID (0-2). Edited together with the sound.'
  },
  {
    key: 'sound',
    label: 'Sound',
    rel: 0,
    min: 0,
    max: 127,
    format: 'sound',
    group: 'source',
    confidence: 'inferred',
    hint: 'Internal sound. The setup stores a sound ID (bank:number); firmware 2.x lists the IDs in a slightly different panel order.'
  },
  {
    key: 'keyLo',
    label: 'Key low',
    rel: 6,
    min: 0,
    max: 127,
    format: 'note',
    group: 'range',
    confidence: 'inferred',
    def: 0
  },
  {
    key: 'keyHi',
    label: 'Key high',
    rel: 7,
    min: 0,
    max: 127,
    format: 'note',
    group: 'range',
    confidence: 'inferred',
    def: 127
  },
  {
    key: 'volume',
    label: 'Volume',
    rel: 21,
    min: 0,
    max: 127,
    format: 'level',
    group: 'mix',
    confidence: 'inferred',
    def: 100
  },
  {
    key: 'pan',
    label: 'Pan',
    rel: 22,
    min: 0,
    max: 127,
    format: 'pan',
    group: 'mix',
    confidence: 'inferred',
    def: 64
  },
  {
    key: 'reverb',
    label: 'Reverb',
    rel: 23,
    min: 0,
    max: 127,
    format: 'level',
    group: 'mix',
    confidence: 'inferred',
    def: 0
  },
  {
    key: 'chorus',
    label: 'Effect / chorus',
    rel: 24,
    min: 0,
    max: 127,
    format: 'level',
    group: 'mix',
    confidence: 'inferred',
    def: 0
  },
  {
    key: 'bend',
    label: 'Bend range',
    rel: 25,
    min: 0,
    max: 12,
    format: 'bend',
    group: 'control',
    confidence: 'inferred',
    def: 2
  },
  {
    key: 'cutoff',
    label: 'Cutoff',
    rel: 28,
    min: 0,
    max: 127,
    format: 'centered',
    group: 'control',
    confidence: 'inferred',
    def: 64
  },
  {
    key: 'attack',
    label: 'Attack',
    rel: 29,
    min: 0,
    max: 127,
    format: 'centered',
    group: 'control',
    confidence: 'inferred',
    def: 64
  }
]

const externalFields: FieldDef[] = [
  {
    key: 'on',
    label: 'On',
    rel: 8,
    min: 0,
    max: 1,
    format: 'bool',
    group: 'state',
    confidence: 'inferred',
    hint: ON_HINT
  },
  {
    key: 'channel',
    label: 'MIDI channel',
    rel: -1,
    min: 0,
    max: 15,
    format: 'channel',
    group: 'source',
    confidence: 'verified'
  },
  {
    key: 'program',
    label: 'Program',
    rel: 0,
    min: 0,
    max: 127,
    format: 'program',
    group: 'source',
    confidence: 'verified',
    hint: 'Program change plus bank select (MSB:LSB), edited as one unit.'
  },
  {
    key: 'bankLsb',
    label: 'Bank LSB',
    rel: 1,
    min: 0,
    max: 127,
    format: 'raw',
    group: 'hidden',
    confidence: 'verified'
  },
  {
    key: 'bankMsb',
    label: 'Bank MSB',
    rel: 2,
    min: 0,
    max: 127,
    format: 'raw',
    group: 'hidden',
    confidence: 'verified'
  },
  {
    key: 'keyLo',
    label: 'Key low',
    rel: 9,
    min: 0,
    max: 127,
    format: 'note',
    group: 'range',
    confidence: 'inferred',
    def: 0
  },
  {
    key: 'keyHi',
    label: 'Key high',
    rel: 10,
    min: 0,
    max: 127,
    format: 'note',
    group: 'range',
    confidence: 'inferred',
    def: 127
  },
  {
    key: 'volume',
    label: 'Volume',
    rel: 24,
    min: 0,
    max: 127,
    format: 'level',
    group: 'mix',
    confidence: 'verified',
    def: 100
  },
  {
    key: 'pan',
    label: 'Pan',
    rel: 25,
    min: 0,
    max: 127,
    format: 'pan',
    group: 'mix',
    confidence: 'verified',
    def: 64
  },
  {
    key: 'reverb',
    label: 'Reverb (CC91)',
    rel: 26,
    min: 0,
    max: 127,
    format: 'level',
    group: 'mix',
    confidence: 'verified',
    def: 0
  },
  {
    key: 'chorus',
    label: 'Chorus (CC93)',
    rel: 27,
    min: 0,
    max: 127,
    format: 'level',
    group: 'mix',
    confidence: 'verified',
    def: 0
  },
  {
    key: 'bend',
    label: 'Bend range',
    rel: 28,
    min: 0,
    max: 12,
    format: 'bend',
    group: 'control',
    confidence: 'verified',
    def: 2
  },
  {
    key: 'cutoff',
    label: 'Cutoff (CC74)',
    rel: 31,
    min: 0,
    max: 127,
    format: 'centered',
    group: 'control',
    confidence: 'verified',
    def: 64
  },
  {
    key: 'attack',
    label: 'Attack (CC73)',
    rel: 32,
    min: 0,
    max: 127,
    format: 'centered',
    group: 'control',
    confidence: 'verified',
    def: 64
  }
]

/** Fields whose bytes only make sense together (merged and diffed as one unit). */
export const COMPOSITES: Record<SectionKind, string[][]> = {
  internal: [['soundBank', 'sound']],
  external: [['program', 'bankMsb', 'bankLsb']]
}

export const SECTIONS: SectionDef[] = [
  ...[0, 1, 2, 3].map((k) => {
    const base = 85 + 43 * k
    return {
      id: `int${k + 1}`,
      zone: k + 1,
      kind: 'internal' as const,
      label: `Zone ${k + 1} · Internal`,
      base,
      fields: internalFields,
      span: [base - 4, base + 39] as [number, number]
    }
  }),
  ...[0, 1, 2, 3].map((k) => {
    const base = 257 + 44 * k
    return {
      id: `ext${k + 1}`,
      zone: k + 1,
      kind: 'external' as const,
      label: `Zone ${k + 1} · MIDI out`,
      base,
      fields: externalFields,
      span: [base - 1, base + 43] as [number, number]
    }
  })
]

export const GLOBAL_SPAN: [number, number] = [0, SECTIONS[0].span[0]]

/** Setup-wide fields; `rel` is an absolute record offset here. */
export const GLOBAL_SECTION: SectionDef = {
  id: 'global',
  zone: 0,
  kind: 'internal',
  label: 'Setup',
  base: 0,
  span: GLOBAL_SPAN,
  fields: [
    {
      key: 'selectedZone',
      label: 'Selected zone',
      rel: 16,
      min: 0,
      max: 3,
      format: 'zone',
      group: 'state',
      confidence: 'inferred',
      hint: "The zone whose SELECT button is active. STORE on the MP8 suggests this zone's sound name."
    }
  ]
}

export function readField(record: Uint8Array, section: SectionDef, field: FieldDef): number {
  return record[section.base + field.rel]
}

export function writeField(
  record: Uint8Array,
  section: SectionDef,
  field: FieldDef,
  value: number
): void {
  const v = Math.max(field.min, Math.min(field.max, Math.round(value)))
  record[section.base + field.rel] = v
}

export function field(section: SectionDef, key: string): FieldDef {
  const f = section.fields.find((x) => x.key === key)
  if (!f) throw new Error(`No field ${key} in ${section.id}`)
  return f
}

export function read(record: Uint8Array, section: SectionDef, key: string): number {
  return record[section.base + field(section, key).rel]
}

export function sectionById(id: string): SectionDef {
  const s = id === 'global' ? GLOBAL_SECTION : SECTIONS.find((x) => x.id === id)
  if (!s) throw new Error(`No section ${id}`)
  return s
}

/** Absolute offsets that belong to the same unit as `offset` (itself included). */
export function compositeOffsets(offset: number): number[] {
  const hit = fieldAt(offset)
  if (!hit) return [offset]
  const group = COMPOSITES[hit.section.kind]?.find((g) => g.includes(hit.field.key))
  if (!group || hit.section.id === 'global') return [offset]
  return group.map((k) => hit.section.base + field(hit.section, k).rel)
}

/** Offsets inside a section's span that no field describes yet. */
export function undecodedRels(section: SectionDef): number[] {
  const known = new Set(section.fields.map((f) => f.rel))
  const out: number[] = []
  for (let o = section.span[0]; o < section.span[1]; o++)
    if (!known.has(o - section.base)) out.push(o - section.base)
  return out
}

/** Every MP8 note-range offset pair (lo, hi), used to keep lo <= hi. */
export function rangePartner(offset: number): { partner: number; isLo: boolean } | null {
  const hit = fieldAt(offset)
  if (!hit) return null
  if (hit.field.key === 'keyLo')
    return { partner: hit.section.base + field(hit.section, 'keyHi').rel, isLo: true }
  if (hit.field.key === 'keyHi')
    return { partner: hit.section.base + field(hit.section, 'keyLo').rel, isLo: false }
  return null
}

/** Human-readable name of a record offset ("Zone 2 · MIDI out · Volume", "Name", "byte #40"). */
export function offsetLabel(offset: number): string {
  if (offset >= 2 && offset < 16) return 'Name'
  const hit = fieldAt(offset)
  if (!hit) return `byte #${offset}`
  const head = fieldAt(compositeOffsets(offset)[0]) ?? hit
  return head.section.id === 'global'
    ? head.field.label
    : `${head.section.label} · ${head.field.label}`
}

export function fieldAt(offset: number): { section: SectionDef; field: FieldDef } | undefined {
  for (const section of [GLOBAL_SECTION, ...SECTIONS])
    for (const field of section.fields)
      if (section.base + field.rel === offset) return { section, field }
  return undefined
}

export function sectionAt(offset: number): SectionDef | undefined {
  return SECTIONS.find((s) => offset >= s.span[0] && offset < s.span[1])
}

/** Parses "C4", "f#5", "Bb2" or a MIDI number. Returns null if invalid. */
export function parseNote(text: string): number | null {
  const t = text.trim()
  if (/^\d+$/.test(t)) return Number(t)
  const m = /^([a-gA-G])([#b]?)(-?\d)$/.exec(t)
  if (!m) return null
  const base = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[m[1].toLowerCase()]!
  const acc = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0
  return base + acc + (Number(m[3]) + 1) * 12
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

export function noteName(n: number): string {
  return `${NOTE_NAMES[n % 12]}${Math.floor(n / 12) - 1}`
}

export function isBlackKey(n: number): boolean {
  return [1, 3, 6, 8, 10].includes(n % 12)
}

export function formatValue(field: FieldDef, v: number): string {
  switch (field.format) {
    case 'note':
      return noteName(v)
    case 'centered': {
      const d = v - 64
      return d === 0 ? '0' : d > 0 ? `+${d}` : `${d}`
    }
    case 'pan': {
      const d = v - 64
      return d === 0 ? 'C' : d > 0 ? `R${d}` : `L${-d}`
    }
    case 'bend':
      return `±${v}`
    case 'channel':
      return `Ch ${v + 1}`
    case 'bool':
      return v ? 'On' : 'Off'
    case 'zone':
      return `Zone ${v + 1}`
    case 'program':
      return `${v + 1} ${GM_PROGRAMS[v] ?? ''}`
    default:
      return String(v)
  }
}

/** General MIDI level 1 program names (0-based). The bank (MSB/LSB) may select a variation. */
export const GM_PROGRAMS = [
  'Acoustic Grand',
  'Bright Acoustic',
  'Electric Grand',
  'Honky-tonk',
  'E.Piano 1',
  'E.Piano 2',
  'Harpsichord',
  'Clavi',
  'Celesta',
  'Glockenspiel',
  'Music Box',
  'Vibraphone',
  'Marimba',
  'Xylophone',
  'Tubular Bells',
  'Dulcimer',
  'Drawbar Organ',
  'Percussive Organ',
  'Rock Organ',
  'Church Organ',
  'Reed Organ',
  'Accordion',
  'Harmonica',
  'Tango Accordion',
  'Nylon Guitar',
  'Steel Guitar',
  'Jazz Guitar',
  'Clean Guitar',
  'Muted Guitar',
  'Overdriven Guitar',
  'Distortion Guitar',
  'Guitar Harmonics',
  'Acoustic Bass',
  'Finger Bass',
  'Pick Bass',
  'Fretless Bass',
  'Slap Bass 1',
  'Slap Bass 2',
  'Synth Bass 1',
  'Synth Bass 2',
  'Violin',
  'Viola',
  'Cello',
  'Contrabass',
  'Tremolo Strings',
  'Pizzicato Strings',
  'Orchestral Harp',
  'Timpani',
  'String Ensemble 1',
  'String Ensemble 2',
  'Synth Strings 1',
  'Synth Strings 2',
  'Choir Aahs',
  'Voice Oohs',
  'Synth Voice',
  'Orchestra Hit',
  'Trumpet',
  'Trombone',
  'Tuba',
  'Muted Trumpet',
  'French Horn',
  'Brass Section',
  'Synth Brass 1',
  'Synth Brass 2',
  'Soprano Sax',
  'Alto Sax',
  'Tenor Sax',
  'Baritone Sax',
  'Oboe',
  'English Horn',
  'Bassoon',
  'Clarinet',
  'Piccolo',
  'Flute',
  'Recorder',
  'Pan Flute',
  'Blown Bottle',
  'Shakuhachi',
  'Whistle',
  'Ocarina',
  'Square Lead',
  'Saw Lead',
  'Calliope Lead',
  'Chiff Lead',
  'Charang Lead',
  'Voice Lead',
  'Fifths Lead',
  'Bass + Lead',
  'New Age Pad',
  'Warm Pad',
  'Polysynth Pad',
  'Choir Pad',
  'Bowed Pad',
  'Metallic Pad',
  'Halo Pad',
  'Sweep Pad',
  'Rain',
  'Soundtrack',
  'Crystal',
  'Atmosphere',
  'Brightness',
  'Goblins',
  'Echoes',
  'Sci-fi',
  'Sitar',
  'Banjo',
  'Shamisen',
  'Koto',
  'Kalimba',
  'Bagpipe',
  'Fiddle',
  'Shanai',
  'Tinkle Bell',
  'Agogo',
  'Steel Drums',
  'Woodblock',
  'Taiko Drum',
  'Melodic Tom',
  'Synth Drum',
  'Reverse Cymbal',
  'Guitar Fret Noise',
  'Breath Noise',
  'Seashore',
  'Bird Tweet',
  'Telephone Ring',
  'Helicopter',
  'Applause',
  'Gunshot'
]
