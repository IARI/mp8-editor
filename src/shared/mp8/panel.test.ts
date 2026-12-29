import { expect, it } from 'vitest'
import { parseHex } from './edit'
import { readDisplay, readLamps } from './panel'

it('reads lamps and display as a real MP8 has them in memory', () => {
  // 6-8-A in SETUP mode, zone 2 selected, all four zones on.
  const m = parseHex(
    '60 80 7c 40 e8 00 70 00 40 80 32 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00'
  )
  const { on, blinking } = readLamps(m)
  expect(blinking).toEqual([])
  const zones = ['int', 'ext', 'on'].flatMap((k) => [1, 2, 3, 4].map((z) => `zone_${k}_${z}`))
  expect(new Set(on)).toEqual(
    new Set([
      ...zones,
      'zone_select_2',
      'upper_6',
      'lower_8',
      'a',
      'setup',
      'tone_modify',
      'efx',
      'reverb'
    ])
  )
  const text = ' 1 Afrika       >2 Afrika Solo  '
  const bytes = Uint8Array.from(text, (c) => c.charCodeAt(0))
  bytes[0] = 5
  expect(readDisplay(bytes)).toEqual(['·1 Afrika       ', '>2 Afrika Solo  '])
})
