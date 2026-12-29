import { describe, expect, it } from 'vitest'
import { applyBytes, applyField, parseHex, parseSlot, setupFromDump, toHex } from './edit'
import { GLOBAL_SECTION, SECTIONS, read } from './layout'
import { SOUND_NAMES, soundAt } from './sounds'
import { RECORD_SIZE, SETUP_COUNT, buildAllDump, setName, slotLabel } from './sysex'

const blank = (): Uint8Array => new Uint8Array(RECORD_SIZE)
const [INT1] = SECTIONS
const EXT1 = SECTIONS[4]

describe('edits by field name', () => {
  it('parses every slot label', () => {
    for (let i = 0; i < SETUP_COUNT; i++) {
      expect(parseSlot(slotLabel(i))).toBe(i)
      expect(parseSlot(i)).toBe(i)
    }
    for (const bad of ['9-1-A', '1-1-E', '256', '-1', '', 'Afrika'])
      expect(() => parseSlot(bad)).toThrow('is not a slot')
  })

  it('takes readable values', () => {
    const r = blank()
    applyField(r, 'int1.keyHi', 'C5')
    applyField(r, 'int1.volume', 90)
    expect(read(r, INT1, 'keyHi')).toBe(72)
    expect(read(r, INT1, 'volume')).toBe(90)
  })

  it('rejects unknown fields and values instead of clamping', () => {
    const r = blank()
    expect(() => applyField(r, 'int1.volume', 128)).toThrow('0-127')
    expect(() => applyField(r, 'int1.volume', 1.5)).toThrow('not valid')
    expect(() => applyField(r, 'int1.nope', 1)).toThrow('No field')
    expect(() => applyField(r, 'int9.volume', 1)).toThrow('No section')
    expect(() => applyField(r, 'volume', 1)).toThrow('not a field')
    expect(() => applyBytes(r, { 432: 1 })).toThrow('offset')
    expect(() => applyBytes(r, { 1: 128 })).toThrow('0-127')
    expect(r).toEqual(blank())
  })

  it('keeps bytes that belong together in step', () => {
    const r = blank()
    applyField(r, 'global.zoneOn1', 'On')
    applyField(r, 'global.mode1', 'MIDI')
    expect([read(r, INT1, 'on'), read(r, EXT1, 'on')]).toEqual([0, 1])
    expect(read(r, GLOBAL_SECTION, 'zoneOn1')).toBe(1)
    expect(() => applyField(r, 'int1.on', 1)).toThrow('global.zoneOn1')
    applyField(r, 'int1.keyLo', 60)
    expect(read(r, INT1, 'keyHi')).toBe(60)
    const position = SOUND_NAMES.findIndex((n, i) => i > 200 && SOUND_NAMES.indexOf(n) === i)
    applyField(r, 'int1.sound', SOUND_NAMES[position])
    expect({ bank: read(r, INT1, 'soundBank'), number: read(r, INT1, 'sound') }).toEqual(
      soundAt(position)
    )
  })

  it('reads hex and dumps', () => {
    expect(toHex(parseHex('F0 40 0x7f,f7'))).toBe('f0 40 7f f7')
    expect(() => parseHex('F0 4')).toThrow('Invalid hex')
    const records = Array.from({ length: SETUP_COUNT }, blank)
    setName(records[190], 'Afrika')
    const all = buildAllDump(records)
    expect(setupFromDump(all, 190).label).toBe('6-8-C Afrika')
    expect(() => setupFromDump(all, null)).toThrow('which slot')
  })
})
