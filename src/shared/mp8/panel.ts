/** The MP8's front panel: codes of its buttons, its lamps and its display, as firmware 2.15 has them. */

const numbered = (name: string, codes: number[]): [string, number][] =>
  codes.map((code, i) => [`${name}_${i + 1}`, code])

/** Every button, tried out one by one on Kawai's code. Held together, they can do more. */
export const BUTTONS: Record<string, number> = Object.fromEntries([
  ...numbered('zone_select', [0x03, 0x02, 0x01, 0x00]),
  ...numbered('zone_on_off', [0x06, 0x07, 0x08, 0x09]),
  // What the four knobs do.
  ['effect', 0x04],
  ['eq', 0x05],
  ['tone_modify', 0x0a],
  ['midi_cc', 0x0b],
  ['sw', 0x0c],
  ['efx', 0x0d],
  ['reverb', 0x0e],
  ['menu_down', 0x10],
  ['menu_up', 0x0f],
  ['value_down', 0x11],
  ['value_up', 0x17],
  ['sound', 0x12],
  ['setup', 0x13],
  ['store', 0x14],
  ['system', 0x15],
  ['transpose', 0x16],
  // SOUND SELECT: upper row, lower row, variation. 6-8-A is upper_6, lower_8, a.
  ...numbered('upper', [0x18, 0x19, 0x1a, 0x1b, 0x1c, 0x1d, 0x2f, 0x2c]),
  ...numbered('lower', [0x1e, 0x1f, 0x20, 0x21, 0x22, 0x23, 0x2e, 0x2b]),
  ['a', 0x28],
  ['b', 0x29],
  ['c', 0x2d],
  ['d', 0x2a]
])

/** Seven 16-bit words: which lamps are on, then the same for which of them blink. */
export const LAMPS = 0xe00e46
export const LAMPS_SIZE = 28
/** What the display shows: 2 x 16 characters. */
export const DISPLAY = 0xe00891

/** Word and bit of each lamp. The zones have three: played inside, MIDI out, zone on. */
const LAMP: Record<string, [number, number]> = {
  ...pairs('zone_select', '3f 2f 1f 0f'),
  ...pairs('zone_int', '0e 1e 2e 3e'),
  ...pairs('zone_ext', '0d 1d 2d 3d'),
  ...pairs('zone_on', '1c 3c 5d 5c'),
  ...pairs('upper', '09 19 29 39 49 59 56 26'),
  ...pairs('lower', '08 18 28 38 48 58 46 16'),
  effect: [4, 15],
  eq: [5, 15],
  tone_modify: [4, 14],
  midi_cc: [5, 14],
  sw: [0, 11],
  efx: [1, 11],
  reverb: [2, 11],
  sound: [0, 10],
  setup: [1, 10],
  store: [2, 10],
  system: [3, 10],
  transpose: [4, 10],
  a: [4, 7],
  b: [5, 7],
  c: [3, 6],
  d: [0, 6]
}
function pairs(name: string, places: string): Record<string, [number, number]> {
  return Object.fromEntries(
    places
      .split(' ')
      .map((p, i) => [`${name}_${i + 1}`, [parseInt(p[0], 16), parseInt(p[1], 16)]] as const)
  )
}

export function readLamps(m: Uint8Array): { on: string[]; blinking: string[] } {
  const lit = (start: number): string[] =>
    Object.entries(LAMP)
      .filter(
        ([, [word, bit]]) =>
          ((((m[start + word * 2] << 8) | m[start + word * 2 + 1]) >> bit) & 1) === 1
      )
      .map(([name]) => name)
  const blinking = lit(LAMPS_SIZE / 2)
  return { on: lit(0).filter((l) => !blinking.includes(l)), blinking }
}

/** Both lines as text. The MP8 has a few symbols of its own; they become a dot. */
export const readDisplay = (m: Uint8Array): [string, string] => {
  const text = Array.from(m, (b) =>
    b === 0x7e ? '→' : b === 0x7f ? '←' : b >= 0x20 && b < 0x7e ? String.fromCharCode(b) : '·'
  ).join('')
  return [text.slice(0, 16), text.slice(16, 32)]
}
