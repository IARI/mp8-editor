import { describe, expect, it } from 'vitest'
import {
  positionOf,
  soundAt,
  soundButton,
  soundLabel,
  SOUND_NAMES,
  SOUND_POSITIONS
} from './sounds'

describe('sound table (firmware 2.15)', () => {
  it('maps every position to a unique ID and back', () => {
    const seen = new Set<string>()
    for (let p = 0; p < SOUND_POSITIONS; p++) {
      const id = soundAt(p)
      seen.add(`${id.bank}:${id.number}`)
      expect(positionOf(id.bank, id.number)).toBe(p)
    }
    expect(seen.size).toBe(SOUND_POSITIONS)
  })
  it('lists the factory Concert Grand (ID 0:4) first', () => {
    expect(positionOf(0, 4)).toBe(0)
    expect(soundLabel(0, 4)).toBe('Concert Grand')
  })
  it('names all 256 positions and their panel buttons', () => {
    expect(SOUND_NAMES).toHaveLength(256)
    expect(SOUND_NAMES[60]).toBe('Marimba')
    expect(soundButton(60)).toBe('E.Piano 8A')
    expect(soundLabel(1, 80)).toBe('Caliope')
    expect(soundButton(208)).toBe('Pad & Synth 5A')
  })
})
