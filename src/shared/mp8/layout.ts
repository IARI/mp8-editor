/**
 * Byte map of one 432-byte MP8 setup record.
 *
 * Source: "MIDI Implementation, 3.4 Setup Data Format" in the Kawai MP8II owner's manual, which is
 * the manual Kawai ships with MP8 firmware 2.x. The record is
 *   common data (84 bytes) + 4 x internal zone data (43) + 4 x external zone data (44).
 * Both zone kinds embed the same 34-byte "Both parameters" block.
 *
 * Offsets of zone fields are relative to the section's sound/program byte P (the second byte of
 * the section). Every range below was checked against all 256 setups and 256 sounds of a real
 * MP8 (firmware 2.15); where the device differs from the manual, the device wins (noted inline).
 */

import { PEDAL_OFFSETS } from './pedal'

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
  | 'enum'
  | 'cc'
export type Confidence = 'verified' | 'documented' | 'inferred'
export type FieldGroup =
  | 'state'
  | 'source'
  | 'range'
  | 'mix'
  | 'effect'
  | 'reverb'
  | 'tone'
  | 'knobs'
  | 'velocity'
  | 'solo'
  | 'controllers'
  | 'piano'
  | 'tx'
  | 'eq'
  | 'tuning'
  | 'pedals'
  | 'hidden'
  | 'reserved'

export interface FieldDef {
  key: string
  label: string
  /** Offset relative to the section's base byte (absolute for the setup-wide section). */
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
  /** Value names for 'enum' fields, indexed by value. */
  options?: string[]
  /** Out-of-range values the MP8 uses as markers (e.g. 127 = "not set"). */
  special?: Record<number, string>
  /** Unit appended to centered values ("dB", "st"). */
  unit?: string
  /** Only bit 0 of the byte is the value (the other bits are undefined and kept). */
  bit0?: boolean
  /** Setup-wide field that belongs to one zone (1-4). */
  zone?: number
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

export const EFX_TYPES = [
  'Chorus',
  'Flanger',
  'Celeste',
  'Ensemble',
  'Delay 1',
  'Delay 2',
  'Delay 3',
  'Delay 4',
  'AutoPan 1',
  'AutoPan 2',
  'AutoPan 3 (drive)',
  'Tremolo 1',
  'Tremolo 2',
  'Tremolo 3 (drive)',
  'Phaser 1',
  'Phaser 2',
  'Rotary 1',
  'Rotary 2 (drive)',
  'Auto Wah',
  'Pedal Wah',
  'Enhancer',
  'Overdrive'
]

/** What the EFX Rate knob controls for each EFX type (manual p.27). */
export const EFX_RATE_MEANING = [
  'rate 0-12.7 Hz',
  'rate 0-12.7 Hz',
  'rate 0-12.7 Hz',
  'rate 0-12.7 Hz',
  'delay time 0-100 %',
  'delay time 0-100 %',
  'delay time 0-100 %',
  'delay time 0-100 %',
  'rate 0-12.7 Hz',
  'rate 0-12.7 Hz',
  'rate 0-12.7 Hz',
  'rate 0-12.7 Hz',
  'rate 0-12.7 Hz',
  'rate 0-12.7 Hz',
  'rate 0-12.7 Hz',
  'rate 0-12.7 Hz',
  'rotor slow/fast',
  'rotor slow/fast',
  'sense 0-100 %',
  'sense 0-100 %',
  'intensity 0-100 %',
  'drive 0-100 %'
]

export const REVERB_TYPES = ['Hall 1', 'Hall 2', 'Stage 1', 'Stage 2', 'Room 1', 'Room 2', 'Plate']

const NOT_SET = { 127: '—' }

/** The 34-byte block shared by internal and external zones, starting at `s` (relative to P). */
function bothFields(s: number, kind: SectionKind): FieldDef[] {
  const int = kind === 'internal'
  const d = (o: Omit<FieldDef, 'confidence'>): FieldDef => ({ confidence: 'documented', ...o })
  const sw = (i: number, key: string, label: string, group: FieldGroup, hint?: string) =>
    d({ key, label, rel: s + i, min: 0, max: 1, format: 'bool', group, def: 1, hint })
  const tone = (i: number, key: string, label: string, hint: string) =>
    d({
      key,
      label,
      rel: s + i,
      min: 14,
      max: 114,
      format: 'centered',
      group: 'tone',
      def: 64,
      hint
    })
  return [
    d({
      key: 'on',
      label: 'On',
      rel: s,
      min: 0,
      max: 1,
      format: 'bool',
      group: 'hidden',
      hint: 'Section plays. The MP8 keeps it equal to "zone on and the zone mode includes this part"; edit the zone mode/on instead.'
    }),
    d({
      key: 'keyLo',
      label: 'Key low',
      rel: s + 1,
      min: 0,
      max: 127,
      format: 'note',
      group: 'range',
      def: 0
    }),
    d({
      key: 'keyHi',
      label: 'Key high',
      rel: s + 2,
      min: 0,
      max: 127,
      format: 'note',
      group: 'range',
      def: 127
    }),
    d({
      key: 'veloSwType',
      label: 'Velocity switch',
      rel: s + 3,
      min: 0,
      max: 2,
      format: 'enum',
      options: ['Off', 'Loud', 'Soft'],
      group: 'velocity',
      def: 0,
      hint: 'Loud: plays only above the switch value. Soft: plays only below it.'
    }),
    d({
      key: 'veloSwValue',
      label: 'Switch value',
      rel: s + 4,
      min: 1,
      max: 127,
      format: 'raw',
      group: 'velocity',
      def: 64
    }),
    d({
      key: 'veloComp',
      label: 'Velocity comp.',
      rel: s + 5,
      min: 0,
      max: 10,
      format: 'raw',
      group: 'velocity',
      def: 10,
      hint: '10 = normal touch response, 0 = flat (every note plays at the velocity offset). The manual table says 1-64-127; the MP8 stores 0-10.'
    }),
    d({
      key: 'solo',
      label: 'Solo (mono)',
      rel: s + 6,
      min: 0,
      max: 1,
      format: 'bool',
      group: 'solo',
      def: 0,
      hint: 'Only one note sounds at a time in this zone.'
    }),
    d({
      key: 'soloMode',
      label: 'Solo priority',
      rel: s + 7,
      min: 0,
      max: 2,
      format: 'enum',
      options: ['Last', 'High', 'Low'],
      group: 'solo',
      def: 0
    }),
    d({
      key: 'transpose',
      label: 'Transpose',
      rel: s + 8,
      min: 28,
      max: 100,
      format: 'centered',
      unit: 'st',
      group: 'range',
      def: 64,
      hint: '±36 semitones. The manual table says ±24, but factory setups use up to ±36 (as the menu chapter says).'
    }),
    sw(9, 'efxSw', 'Effect', 'effect', 'EFX button for this zone.'),
    sw(10, 'revSw', 'Reverb', 'reverb', 'REVERB button for this zone.'),
    int
      ? d({
          key: 'damperSw',
          label: 'Damper pedal',
          rel: s + 11,
          min: 0,
          max: 2,
          format: 'enum',
          options: ['Off', 'Normal', 'Hold'],
          group: 'controllers',
          def: 1
        })
      : sw(11, 'damperSw', 'Damper pedal', 'controllers'),
    sw(12, 'footSw', 'Foot switch', 'controllers'),
    sw(13, 'expSw', 'Expression pedal', 'controllers'),
    sw(14, 'modSw', 'Mod wheel', 'controllers'),
    sw(15, 'benderSw', 'Pitch bender', 'controllers'),
    d({
      key: 'volume',
      label: 'Volume',
      rel: s + 16,
      min: 0,
      max: 127,
      format: 'level',
      group: 'mix',
      def: 100
    }),
    d({
      key: 'pan',
      label: 'Pan',
      rel: s + 17,
      min: 0,
      max: 127,
      format: 'pan',
      group: 'mix',
      def: 64
    }),
    d({
      key: 'reverb',
      label: 'Reverb depth',
      rel: s + 18,
      min: 0,
      max: 127,
      format: 'level',
      group: 'reverb',
      def: 0,
      hint: int ? 'RvD knob.' : 'Sent as CC91.'
    }),
    d({
      key: 'chorus',
      label: 'Effect depth',
      rel: s + 19,
      min: 0,
      max: 127,
      format: 'level',
      group: 'effect',
      def: 0,
      hint: int
        ? 'EfD knob: send level or wet balance, depending on the EFX type.'
        : 'Sent as CC93.'
    }),
    d({
      key: 'bend',
      label: 'Bend range',
      rel: s + 20,
      min: 0,
      max: int ? 7 : 12,
      format: 'bend',
      group: 'controllers',
      def: 2
    }),
    d({
      key: 'fineTune',
      label: 'Fine tune',
      rel: s + 22,
      min: 1,
      max: 127,
      format: 'centered',
      group: 'range',
      def: 64,
      hint: '±63 steps of 50/63 cent.'
    }),
    tone(23, 'cutoff', 'Cutoff', 'TONE MODIFY: brighter (+) or duller (-).'),
    tone(24, 'attack', 'Attack', 'TONE MODIFY: higher = slower attack.'),
    tone(25, 'decay', 'Decay', 'TONE MODIFY: time from the peak to the sustain level.'),
    tone(26, 'release', 'Release', 'TONE MODIFY: fade-out time after the key is released.'),
    ...(['A', 'B', 'C', 'D'] as const).map((n, i) =>
      d({
        key: `cc${n}`,
        label: `Knob ${n}`,
        rel: s + 27 + i,
        min: 0,
        max: 127,
        format: 'raw',
        group: 'knobs',
        def: 64,
        hint: `MIDI CC# knob ${n} value. Which controller it sends is set per zone in the setup.`
      })
    ),
    d({
      key: 'veloOffset',
      label: 'Velocity offset',
      rel: s + 31,
      min: 1,
      max: 127,
      format: 'raw',
      group: 'velocity',
      def: 60,
      hint: 'Velocity used when velocity compression is below 10.'
    })
  ]
}

const internalFields: FieldDef[] = [
  {
    key: 'soundBank',
    label: 'Sound bank',
    rel: -1,
    min: 0,
    max: 2,
    format: 'raw',
    group: 'hidden',
    confidence: 'documented',
    hint: 'Tone number MSB (0-2). Edited together with the sound.'
  },
  {
    key: 'sound',
    label: 'Sound',
    rel: 0,
    min: 0,
    max: 127,
    format: 'sound',
    group: 'source',
    confidence: 'documented',
    hint: 'Internal sound. The setup stores a sound ID (bank:number); firmware 2.x lists the IDs in a slightly different panel order.'
  },
  {
    key: 'voicing',
    label: 'Voicing',
    rel: 1,
    min: 0,
    max: 5,
    format: 'enum',
    options: ['Normal', 'Mellow 1', 'Mellow 2', 'Dynamic', 'Bright 1', 'Bright 2'],
    group: 'piano',
    confidence: 'documented',
    def: 0,
    hint: 'Piano sounds only.'
  },
  {
    key: 'damperReso',
    label: 'Damper reso.',
    rel: 3,
    min: 0,
    max: 10,
    format: 'raw',
    special: NOT_SET,
    group: 'piano',
    confidence: 'documented',
    def: 5,
    hint: 'Piano sounds only. 0 = off.'
  },
  {
    key: 'stringReso',
    label: 'String reso.',
    rel: 4,
    min: 0,
    max: 10,
    format: 'raw',
    special: NOT_SET,
    group: 'piano',
    confidence: 'documented',
    def: 5,
    hint: 'Piano sounds only. 0 = off.'
  },
  ...bothFields(5, 'internal'),
  {
    key: 'efxType',
    label: 'Effect type',
    rel: 39,
    min: 0,
    max: 21,
    format: 'enum',
    options: EFX_TYPES,
    special: { 127: 'Sound default' },
    group: 'effect',
    confidence: 'documented',
    hint: '127 = not set; seen in internal parts of MIDI-only zones.'
  },
  {
    key: 'efxRate',
    label: 'Effect rate',
    rel: 40,
    min: 0,
    max: 127,
    format: 'raw',
    special: NOT_SET,
    group: 'effect',
    confidence: 'documented',
    hint: 'EfR knob. Its meaning depends on the effect type (rate, delay time, rotor speed, sense, drive).'
  },
  {
    key: 'keyOff',
    label: 'Key-off effect',
    rel: 41,
    min: 0,
    max: 10,
    format: 'raw',
    special: NOT_SET,
    group: 'piano',
    confidence: 'documented',
    def: 5,
    hint: 'Piano sounds only. Every setup stores 127 (not set); sounds store 5.'
  }
]

const externalFields: FieldDef[] = [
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
  ...(
    [
      ['prgTx', 'Send program', 'Send the program change when the setup is recalled.'],
      ['bankTx', 'Send bank', 'Send bank select (MSB/LSB) when the setup is recalled.'],
      ['volTx', 'Send volume', 'Send the volume when the setup is recalled.'],
      [
        'ccTx',
        'Send controllers',
        'Send pan, fine tune and knob values when the setup is recalled.'
      ],
      ['bendTx', 'Send bend range', 'Send the bend range (RPN) when the setup is recalled.']
    ] as const
  ).map(([key, label, hint], i): FieldDef => ({
    key,
    label,
    rel: 3 + i,
    min: 0,
    max: 1,
    format: 'bool',
    group: 'tx',
    confidence: 'documented',
    def: 1,
    hint
  })),
  ...bothFields(8, 'external'),
  {
    key: 'txKeyboard',
    label: 'Send notes',
    rel: 42,
    min: 0,
    max: 127,
    format: 'bool',
    bit0: true,
    group: 'tx',
    confidence: 'documented',
    def: 127,
    hint: 'Keyboard on/off: whether playing the keys sends notes. Bit 0 of this byte.'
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
      span: [base - 1, base + 42] as [number, number]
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

export const ZONE_MODES = ['Both', 'Int', 'MIDI']
export const TEMPERAMENTS = [
  'Equal',
  'Pure Major',
  'Pure Minor',
  'Pythagorean',
  'Meantone',
  'Werckmeister',
  'Kirnberger',
  'User'
]
const KEYS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']

function perZone(z: number): FieldDef[] {
  return [
    {
      key: `mode${z}`,
      label: 'Mode',
      rel: 20 + z,
      min: 0,
      max: 2,
      format: 'enum',
      options: ZONE_MODES,
      group: 'state',
      confidence: 'documented',
      zone: z,
      hint: 'Int plays MP8 sounds, MIDI sends to external gear, Both does both.'
    },
    {
      key: `zoneOn${z}`,
      label: 'On',
      rel: 24 + z,
      min: 0,
      max: 1,
      format: 'bool',
      group: 'state',
      confidence: 'documented',
      zone: z
    },
    {
      key: `editPart${z}`,
      label: 'Edit part',
      rel: 16 + z,
      min: 1,
      max: 2,
      format: 'enum',
      options: ['', 'Int', 'MIDI'],
      group: 'hidden',
      confidence: 'documented',
      zone: z,
      hint: 'Which part the panel edits in Both mode (UI state only).'
    },
    ...(['A', 'B', 'C', 'D'] as const).map((n, i): FieldDef => ({
      key: `ccNum${n}${z}`,
      label: `Knob ${n} CC#`,
      rel: 38 + 4 * (z - 1) + i,
      min: 0,
      max: 119,
      format: 'cc',
      group: 'knobs',
      confidence: 'documented',
      zone: z,
      def: [10, 70, 76, 77][i],
      hint: 'Controller number the MIDI CC# knob sends. Internal sounds react to 10, 70, 71, 76, 77, 78 and 93 only.'
    }))
  ]
}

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
      key: 'setupId',
      label: 'Setup data ID',
      rel: 0,
      min: 0,
      max: 1,
      format: 'raw',
      group: 'hidden',
      confidence: 'documented'
    },
    {
      key: 'selectedZone',
      label: 'Selected zone',
      rel: 16,
      min: 0,
      max: 3,
      format: 'zone',
      group: 'state',
      confidence: 'documented',
      hint: "The zone whose SELECT button is active. STORE on the MP8 suggests this zone's sound name."
    },
    ...[1, 2, 3, 4].flatMap(perZone),
    {
      key: 'knobMode',
      label: 'Knob mode',
      rel: 29,
      min: 0,
      max: 3,
      format: 'enum',
      options: ['Effect', 'EQ', 'Tone modify', 'MIDI CC#'],
      group: 'state',
      confidence: 'documented',
      hint: 'Which function the four control knobs start in.'
    },
    ...(
      [
        ['eqLo', 'Low'],
        ['eqMidLo', 'Mid low'],
        ['eqMidHi', 'Mid high'],
        ['eqHi', 'High']
      ] as const
    ).map(([key, label], i): FieldDef => ({
      key,
      label,
      rel: 30 + i,
      min: 52,
      max: 76,
      format: 'centered',
      unit: 'dB',
      group: 'eq',
      confidence: 'documented',
      def: 64,
      hint: 'Setup EQ for the internal sounds, -12 to +12 dB.'
    })),
    {
      key: 'reverbType',
      label: 'Reverb type',
      rel: 36,
      min: 0,
      max: 6,
      format: 'enum',
      options: REVERB_TYPES,
      group: 'reverb',
      confidence: 'documented',
      hint: 'One reverb for all internal zones; each zone sets its own depth.'
    },
    {
      key: 'reverbTime',
      label: 'Reverb time',
      rel: 37,
      min: 0,
      max: 127,
      format: 'raw',
      group: 'reverb',
      confidence: 'documented',
      hint: 'RvT knob: 0.3-5.0 s for halls and stages, 0.3-3.0 s for rooms and plate.'
    },
    {
      key: 'footCc',
      label: 'Foot switch CC#',
      rel: 54,
      min: 0,
      max: 120,
      format: 'cc',
      special: { 120: 'SW button' },
      group: 'pedals',
      confidence: 'documented',
      def: 66
    },
    {
      key: 'expCc',
      label: 'Expression CC#',
      rel: 55,
      min: 0,
      max: 121,
      format: 'cc',
      special: { 120: 'Aftertouch', 121: 'Rotary slow/fast' },
      group: 'pedals',
      confidence: 'documented',
      def: 11
    },
    {
      key: 'wheelCc',
      label: 'Mod wheel CC#',
      rel: 77,
      min: 0,
      max: 119,
      format: 'cc',
      special: { 127: 'Modulation (default)' },
      group: 'pedals',
      confidence: 'documented',
      hint: 'Every setup stores 127 here, presumably "default" (CC1).'
    },
    // One value in two bytes; see pedal.ts.
    ...(
      [
        ['pedalHigh', PEDAL_OFFSETS[0], 1],
        ['pedalLow', PEDAL_OFFSETS[1], 127]
      ] as const
    ).map(([key, rel, max]): FieldDef => ({
      key,
      label: 'Foot switch',
      rel,
      min: 0,
      max,
      format: 'raw',
      special: NOT_SET,
      group: 'pedals',
      confidence: 'verified',
      hint: 'Whether the foot switch changes the setup, and where it goes. Needs the MP8 Editor firmware: V2.15 Editor 7 or later for all choices; before, only a target counts, and only with SYSTEM > Foot SW > Setup+.'
    })),
    {
      key: 'leftPedal',
      label: 'Left pedal',
      rel: 76,
      min: 0,
      max: 127,
      format: 'enum',
      options: ['Sostenuto'],
      special: { 127: 'Soft' },
      group: 'pedals',
      confidence: 'documented'
    },
    {
      key: 'fnSwType',
      label: 'SW button',
      rel: 58,
      min: 0,
      max: 7,
      format: 'enum',
      options: [
        'Panel lock',
        'Touch curve',
        'Rotary slow/fast',
        'EQ bypass',
        'Wheel lock',
        'Foot switch lock',
        'Exp. pedal lock',
        'Ext. seq. start/stop'
      ],
      group: 'pedals',
      confidence: 'verified',
      hint: 'What the SW button on the panel does, and the foot switch, too, if its CC# is "SW button".'
    },
    {
      key: 'fnSw',
      label: 'SW button lit',
      rel: 59,
      min: 0,
      max: 1,
      format: 'bool',
      group: 'pedals',
      confidence: 'documented'
    },
    {
      key: 'masterVolume',
      label: 'Master volume',
      rel: 75,
      min: 0,
      max: 127,
      format: 'level',
      group: 'mix',
      confidence: 'documented',
      def: 127
    },
    {
      key: 'stretch',
      label: 'Stretch tuning',
      rel: 60,
      min: 0,
      max: 4,
      format: 'enum',
      options: ['Off', 'On', 'Piano', 'On wide', 'Piano wide'],
      group: 'tuning',
      confidence: 'documented'
    },
    {
      key: 'temperament',
      label: 'Temperament',
      rel: 61,
      min: 0,
      max: 7,
      format: 'enum',
      options: TEMPERAMENTS,
      group: 'tuning',
      confidence: 'documented'
    },
    {
      key: 'temperamentKey',
      label: 'Temperament key',
      rel: 62,
      min: 0,
      max: 11,
      format: 'enum',
      options: KEYS,
      group: 'tuning',
      confidence: 'documented'
    },
    ...KEYS.map((k, i): FieldDef => ({
      key: `tune${i}`,
      label: `User tuning ${k}`,
      rel: 63 + i,
      min: 14,
      max: 114,
      format: 'centered',
      unit: '¢',
      group: 'tuning',
      confidence: 'documented',
      def: 64
    }))
  ]
}

/** Global field keys of zone z (1-4). */
export const zoneKey = (base: string, z: number): string => `${base}${z}`

/**
 * Bytes to write when zone z (1-4) changes mode or on/off. The MP8 keeps each section's own
 * on byte equal to "zone on and the mode includes this part" (true for all 2048 sections of a
 * full dump), so both are written together.
 */
export function zoneStateBytes(z: number, mode: number, on: number): Record<number, number> {
  const g = (k: string): number => field(GLOBAL_SECTION, k).rel
  const int = SECTIONS[z - 1]
  const ext = SECTIONS[z + 3]
  return {
    [g(`mode${z}`)]: mode,
    [g(`zoneOn${z}`)]: on,
    [int.base + field(int, 'on').rel]: on && mode !== 2 ? 1 : 0,
    [ext.base + field(ext, 'on').rel]: on && mode !== 1 ? 1 : 0
  }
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
  const at = section.base + field.rel
  if (field.bit0) {
    record[at] = (record[at] & 0x7e) | (value ? 1 : 0)
    return
  }
  const v = Math.round(value)
  record[at] = field.special?.[v] !== undefined ? v : Math.max(field.min, Math.min(field.max, v))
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
  if ((PEDAL_OFFSETS as readonly number[]).includes(offset)) return [...PEDAL_OFFSETS]
  const hit = fieldAt(offset)
  if (!hit) return [offset]
  const group = COMPOSITES[hit.section.kind]?.find((g) => g.includes(hit.field.key))
  if (!group || hit.section.id === 'global') return [offset]
  return group.map((k) => hit.section.base + field(hit.section, k).rel)
}

/** Offsets inside a section's span that no field describes (reserved / undefined bytes). */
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

export function formatValue(field: FieldDef, raw: number): string {
  const v = field.bit0 ? raw & 1 : raw
  const special = field.special?.[v]
  if (special !== undefined) return special
  switch (field.format) {
    case 'note':
      return noteName(v)
    case 'centered': {
      const d = v - 64
      const u = field.unit ? ` ${field.unit}` : ''
      return d === 0 ? `0${u}` : d > 0 ? `+${d}${u}` : `${d}${u}`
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
    case 'enum':
      return field.options?.[v] ?? `#${v}`
    case 'cc':
      return ccName(v)
    default:
      return String(v)
  }
}

/** Short names of MIDI controllers, for the knob / pedal assignments. */
export const CC_NAMES: Record<number, string> = {
  0: 'Bank MSB',
  1: 'Modulation',
  2: 'Breath',
  4: 'Foot ctrl',
  5: 'Portamento time',
  6: 'Data entry',
  7: 'Volume',
  8: 'Balance',
  10: 'Pan',
  11: 'Expression',
  12: 'Effect ctrl 1',
  13: 'Effect ctrl 2',
  16: 'General 1',
  17: 'General 2',
  18: 'General 3',
  19: 'General 4',
  32: 'Bank LSB',
  64: 'Sustain',
  65: 'Portamento',
  66: 'Sostenuto',
  67: 'Soft pedal',
  68: 'Legato',
  69: 'Hold 2',
  70: 'Sustain level',
  71: 'Resonance',
  72: 'Release',
  73: 'Attack',
  74: 'Cutoff',
  75: 'Decay',
  76: 'Vibrato rate',
  77: 'Vibrato depth',
  78: 'Vibrato delay',
  80: 'General 5',
  81: 'General 6',
  82: 'General 7',
  83: 'General 8',
  84: 'Portamento ctrl',
  91: 'Reverb depth',
  92: 'Tremolo depth',
  93: 'Chorus depth',
  94: 'Celeste depth',
  95: 'Phaser depth'
}

export function ccName(n: number): string {
  return CC_NAMES[n] ? `${n} ${CC_NAMES[n]}` : `CC ${n}`
}

/** The value a field shows (bit fields only use bit 0). */
export function fieldValue(record: Uint8Array, section: SectionDef, field: FieldDef): number {
  const v = record[section.base + field.rel]
  return field.bit0 ? v & 1 : v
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
