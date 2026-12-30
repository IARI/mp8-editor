/** Lists for the picker, and which icon stands for which sound. */
import { CC_NAMES, GM_PROGRAMS, ccName, type FieldDef } from '@shared/mp8/layout'
import { SOUND_CATEGORIES, SOUND_NAMES, SOUND_POSITIONS, soundButton } from '@shared/mp8/sounds'

/** SVG paths on a 24 x 24 grid, drawn with a line. */
export const ICONS = {
  piano: 'M3 5h18v14H3zM9 13v6M15 13v6M7.5 5v8h3V5M13.5 5v8h3V5',
  epiano: 'M3 7h18v6H3zM7 13l-2 7M17 13l2 7M8 7v3M12 7v3M16 7v3',
  drawbar: 'M6 3v8M12 3v12M18 3v5M4 11h4v4H4zM10 15h4v4h-4zM16 8h4v4h-4z',
  pipes: 'M4 20V10h3v10M10.5 20V4h3v16M17 20V10h3v10M2 20h20',
  strings:
    'M12 2v8M10 4h4M12 9c-4 0-4.5 3-3 4.5-3 1.5-3 7.5 3 7.5s6-6 3-7.5c1.5-1.5 1-4.5-3-4.5zM10.5 17h3',
  voice: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3',
  brass:
    'M2 12h13c3 0 5-2 6-5v10c-1-3-3-5-6-5M6 12v3a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2v-3M8 12V8M10.5 12V8M13 12V8',
  sax: 'M5 3h4v12a4 4 0 0 0 8 0v-3l4-2v6a8 8 0 0 1-15 2V4M12 8h.01M12 12h.01',
  flute: 'M3 18L18 3l3 3L6 21zM10 14h.01M13 11h.01M16 8h.01',
  synth: 'M2 12h3l3-7 4 14 4-14 3 7h3',
  pad: 'M2 9c3-4 6-4 10 0s7 4 10 0M2 15c3-4 6-4 10 0s7 4 10 0',
  guitar:
    'M20 4l-7 7M18 2l4 4M13 11c-2-2-5-1-5 1-1 1-4 1-5 4s3 6 6 5 3-4 4-5c2 0 3-3 0-5zM8 16h.01',
  bass: 'M6 9a4 4 0 0 1 8-1c1 6-3 9-8 12M7 9h.01M18 7h.01M18 12h.01',
  mallet: 'M4 5v14M9 7v10M14 8.5v7M19 10v4M2 9l18 2M2 15l18-2',
  bell: 'M5 16c3-2 2-9 7-9s4 7 7 9zM12 4v3M10 19a2 2 0 0 0 4 0',
  drums: 'M4 9a8 3 0 1 0 16 0a8 3 0 1 0-16 0M4 9v8c0 4 16 4 16 0V9',
  accordion:
    'M3 5h4v14H3zM17 5h4v14h-4zM7 7l2.5 2L12 7l2.5 2L17 7M7 17l2.5-2 2.5 2 2.5-2 2.5 2M12 7v10',
  harp: 'M6 21V4c4 0 5 4 12 3L7 21M9.5 6v10M12.5 7.5v6M15 8v3'
}
export type Icon = keyof typeof ICONS

export interface PickItem {
  value: number
  label: string
  /** Shown at the right; searched too. */
  note?: string
  noteTitle?: string
  icon?: Icon
}
export interface PickGroup {
  title: string
  items: PickItem[]
}

/** Per sound category: the usual icon, and exceptions by name. */
const SOUND_ICONS: [Icon, [RegExp, Icon][]][] = [
  ['piano', []],
  [
    'epiano',
    [
      [/Celesta|Bells/, 'bell'],
      [/^(Vibraphone|Octave Vibes|(Hard )?Marimba|Xylophone|Steel Drums)$/, 'mallet']
    ]
  ],
  ['drawbar', []],
  [
    'pipes',
    [
      [/Accordion|Harmo/, 'accordion'],
      [/Elec\. Organ|60's Organ/, 'drawbar']
    ]
  ],
  ['strings', [[/Choir|Scat|Jazz Ensemble|Pop Ensemble|Contemp|Itopia|Halo|Vocal/, 'voice']]],
  [
    'brass',
    [
      [/&/, 'brass'],
      [/Sax|Alto|Soprano|Tenor/, 'sax'],
      [/Flute|Oboe|Bassoon|Clarinet/, 'flute']
    ]
  ],
  [
    'pad',
    [
      [/Pad/, 'pad'],
      [/Lead|lead|Saw|Classic Synth|Caliope|Chiff|Analog Brass/, 'synth']
    ]
  ],
  [
    'guitar',
    [
      [/Bass/, 'bass'],
      [/ Set/, 'drums'],
      [/^Harp$/, 'harp']
    ]
  ]
]

export function soundIcon(position: number): Icon {
  const [usual, exceptions] = SOUND_ICONS[position >> 5]
  return exceptions.find(([name]) => name.test(SOUND_NAMES[position]))?.[1] ?? usual
}

const GM_FAMILIES = [
  'Piano',
  'Mallets & bells',
  'Organ',
  'Guitar',
  'Bass',
  'Strings',
  'Ensemble',
  'Brass',
  'Reed',
  'Pipe',
  'Synth lead',
  'Synth pad',
  'Synth effects',
  'World',
  'Percussion',
  'Sound effects'
]
/** First program (0-based) of each run with the same icon. */
const GM_ICONS: [number, Icon][] = [
  [0, 'piano'],
  [4, 'epiano'],
  [6, 'piano'],
  [7, 'epiano'],
  [8, 'bell'],
  [11, 'mallet'],
  [14, 'bell'],
  [15, 'harp'],
  [16, 'drawbar'],
  [19, 'pipes'],
  [21, 'accordion'],
  [24, 'guitar'],
  [32, 'bass'],
  [40, 'strings'],
  [46, 'harp'],
  [47, 'drums'],
  [48, 'strings'],
  [52, 'voice'],
  [55, 'strings'],
  [56, 'brass'],
  [64, 'sax'],
  [68, 'flute'],
  [80, 'synth'],
  [88, 'pad'],
  [104, 'guitar'],
  [108, 'mallet'],
  [109, 'flute'],
  [110, 'strings'],
  [111, 'flute'],
  [112, 'bell'],
  [114, 'mallet'],
  [115, 'drums'],
  [120, 'synth']
]
export const programIcon = (program: number): Icon =>
  GM_ICONS.findLast(([first]) => first <= program)![1]

const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i)

/** Values are positions in the MP8's list of sounds. */
export const SOUND_GROUPS: PickGroup[] = SOUND_CATEGORIES.map((title, c) => ({
  title,
  items: range(SOUND_POSITIONS)
    .filter((p) => p >> 5 === c)
    .map((p) => ({
      value: p,
      label: SOUND_NAMES[p],
      note: soundButton(p).slice(title.length + 1),
      noteTitle: `On the MP8: ${soundButton(p)}`,
      icon: soundIcon(p)
    }))
}))

export const PROGRAM_GROUPS: PickGroup[] = GM_FAMILIES.map((title, f) => ({
  title,
  items: range(8).map((i) => {
    const program = f * 8 + i
    return {
      value: program,
      label: GM_PROGRAMS[program],
      note: String(program + 1),
      icon: programIcon(program)
    }
  })
}))

/** Controllers that a field accepts: those with a name first. */
export function controllerGroups(f: FieldDef): PickGroup[] {
  const special = Object.entries(f.special ?? {}).map(([v, label]) => ({ value: Number(v), label }))
  const all = range(f.max + 1).filter((n) => n >= f.min)
  const named = all.filter((n) => CC_NAMES[n])
  return [
    {
      title: 'Common',
      items: [...special, ...named.map((n) => ({ value: n, label: CC_NAMES[n], note: `CC ${n}` }))]
    },
    {
      title: 'Others',
      items: all.filter((n) => !CC_NAMES[n]).map((n) => ({ value: n, label: ccName(n) }))
    }
  ]
}

/** Groups with the items that match every word; empty groups stay, so the categories don't move. */
export function filterGroups(groups: PickGroup[], query: string): PickGroup[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return groups
  return groups.map((g) => ({
    title: g.title,
    items: g.items.filter((item) => {
      const text = `${item.label} ${item.note ?? ''} ${g.title}`.toLowerCase()
      return words.every((w) => text.includes(w))
    })
  }))
}
