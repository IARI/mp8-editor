import { describe, expect, it } from 'vitest'
import { parseHex } from './edit'
import { checkRawMessage, describeMessage } from './raw'

const check =
  (hex: string, experimental = false) =>
  () =>
    checkRawMessage(parseHex(hex), experimental)

describe('raw MIDI messages', () => {
  it('lets normal MIDI through', () => {
    for (const ok of ['90 3C 64', 'B0 07 7F', 'C0 05', 'F0 7E 7F 06 01 F7'])
      expect(check(ok)).not.toThrow()
  })

  it('needs a flag for Kawai SysEx with unknown effect', () => {
    expect(check('F0 40 00 01 00 0E F7')).toThrow('experimental')
    expect(check('F0 40 00 01 00 0E F7', true)).not.toThrow()
  })

  it('never sends firmware updates, dumps or bulk data', () => {
    // Start, target and end messages of an update, on any device byte.
    for (const dev of ['7F', '00'])
      for (const body of ['40 00', '01 01 03 64 00 00 00 1B 00 00', '7B 00'])
        expect(check(`F0 40 ${dev} 70 7F 7F ${body} F7`, true)).toThrow('Firmware')
    expect(check('F0 40 00 20 00 0E 01 F7', true)).toThrow('buffer_send')
    expect(check('F0 40 00 21 00 0E 01 F7', true)).toThrow('mp8_write')
    expect(check(`F0 40 00 01 ${'00 '.repeat(100)} F7`, true)).toThrow('limited')
  })

  it('rejects anything that is not one complete message', () => {
    for (const bad of ['90 3C', '90 3C 64 90', '3C 64', 'F0 7E 01', 'FF', 'F0 7E F0 40 F7'])
      expect(check(bad, true)).toThrow()
  })

  it('describes messages', () => {
    expect(describeMessage([0x90, 60, 100])).toBe('Note on C4 velocity 100, ch 1')
    expect(describeMessage([0xc1, 5])).toBe('Program change 6, ch 2')
    expect(describeMessage([0xb0, 101, 0])).toBe('CC 101 = 0, ch 1')
    expect(describeMessage([0xb0, 6, 2])).toBe('CC 6 Data entry = 2, ch 1')
  })
})
