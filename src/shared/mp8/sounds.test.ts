import { describe, expect, it } from 'vitest'
import { positionOf, soundAt, soundLabel, SOUND_POSITIONS } from './sounds'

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
    expect(soundLabel(0, 4)).toBe('Sound 001')
  })
})
