import { describe, expect, it } from 'vitest'
import { GLOBAL_SECTION, field } from '@shared/mp8/layout'
import { SOUND_NAMES } from '@shared/mp8/sounds'
import {
  PROGRAM_GROUPS,
  SOUND_GROUPS,
  controllerGroups,
  filterGroups,
  programIcon,
  soundIcon,
  type PickGroup
} from './instruments'

const values = (groups: PickGroup[]): number[] => groups.flatMap((g) => g.items.map((i) => i.value))
const labels = (groups: PickGroup[]): string[] => groups.flatMap((g) => g.items.map((i) => i.label))
const upTo = (n: number): number[] => Array.from({ length: n }, (_, i) => i)
const iconOf = (name: string): string => soundIcon(SOUND_NAMES.indexOf(name))

describe('picker lists', () => {
  it('hold every sound and program once, in order', () => {
    expect(values(SOUND_GROUPS)).toEqual(upTo(256))
    expect(values(PROGRAM_GROUPS)).toEqual(upTo(128))
    expect(labels(SOUND_GROUPS).every(Boolean)).toBe(true)
  })

  it('offer exactly the controllers that a field accepts', () => {
    const wheel = field(GLOBAL_SECTION, 'wheelCc')
    const offered = values(controllerGroups(wheel)).sort((a, b) => a - b)
    expect(offered).toEqual([...upTo(wheel.max + 1).filter((n) => n >= wheel.min), 127])
  })

  it('find by words, category, button and number', () => {
    expect(labels(filterGroups(SOUND_GROUPS, 'flute'))).toContain('Ballad Flute')
    expect(labels(filterGroups(SOUND_GROUPS, 'wind 7b'))).toEqual(['Ballad Flute'])
    expect(labels(filterGroups(PROGRAM_GROUPS, '74'))).toEqual(['Flute'])
    expect(values(filterGroups(SOUND_GROUPS, 'xyzzy'))).toEqual([])
    expect(filterGroups(SOUND_GROUPS, 'xyzzy')).toHaveLength(8)
  })

  it('show the instrument', () => {
    expect(iconOf('Ballad Flute')).toBe('flute')
    expect(iconOf('Exp Tenor')).toBe('sax')
    expect(iconOf('Tp&Bone&Tenor')).toBe('brass')
    expect(iconOf('Marimba')).toBe('mallet')
    expect(iconOf('Clavi & Marim')).toBe('epiano')
    expect(iconOf('Caliope')).toBe('synth')
    expect(iconOf('HawaiianGuitar')).toBe('guitar')
    expect(programIcon(73)).toBe('flute')
    expect(programIcon(127)).toBe('synth')
  })
})
