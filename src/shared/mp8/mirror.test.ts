import { describe, expect, it } from 'vitest'
import { RECORD_SIZE } from './sysex'
import { canMirror, partValue, sameParts, writeMirrored } from './mirror'

describe('mirrored zone parts', () => {
  it('writes both parts of one zone only', () => {
    const r = new Uint8Array(RECORD_SIZE)
    writeMirrored(r, 2, 'int', 'volume', 90)
    expect(partValue(r, 2, 'int', 'volume')).toBe(90)
    expect(partValue(r, 2, 'ext', 'volume')).toBe(90)
    expect(sameParts(r, 2, 'volume')).toBe(true)
    expect(r.filter((b) => b).length).toBe(2)
  })

  it('treats the internal damper Hold as on for MIDI out', () => {
    const r = new Uint8Array(RECORD_SIZE)
    writeMirrored(r, 1, 'int', 'damperSw', 2)
    expect(partValue(r, 1, 'ext', 'damperSw')).toBe(1)
    expect(sameParts(r, 1, 'damperSw')).toBe(true)
    writeMirrored(r, 1, 'ext', 'damperSw', 1)
    expect(partValue(r, 1, 'int', 'damperSw')).toBe(2)
    writeMirrored(r, 1, 'ext', 'damperSw', 0)
    expect(partValue(r, 1, 'int', 'damperSw')).toBe(0)
  })

  it('knows that internal sounds bend less than MIDI out', () => {
    expect(canMirror(1, 'ext', 'bend', 12)).toBe(false)
    expect(canMirror(1, 'ext', 'bend', 7)).toBe(true)
  })

  it('keeps the key range of both parts valid', () => {
    const r = new Uint8Array(RECORD_SIZE)
    writeMirrored(r, 1, 'int', 'keyHi', 60)
    writeMirrored(r, 1, 'int', 'keyLo', 72)
    expect(partValue(r, 1, 'int', 'keyHi')).toBe(72)
    expect(partValue(r, 1, 'ext', 'keyHi')).toBe(72)
  })
})
