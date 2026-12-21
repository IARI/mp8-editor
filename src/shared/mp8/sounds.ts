/**
 * Internal sounds. A setup stores a sound ID (bank 0-2 : number 0-127). The panel's sound list
 * shows 256 positions; each position plays one ID.
 *
 * Under firmware 1.30 position n played ID n. Firmware 2.x reordered a few positions; the table
 * below is the factory mapping read from a Dump All Sound of an MP8 on 2.15 (record bytes 8/9).
 */

export interface SoundId {
  bank: number
  number: number
}

/** position -> ID for the positions 2.15 moved; every other position p plays ID (p>>7, p&127). */
const MOVED_215: Record<number, [number, number]> = {
  0: [0, 4],
  1: [0, 5],
  2: [0, 6],
  3: [0, 7],
  4: [0, 0],
  5: [0, 1],
  6: [0, 2],
  7: [0, 3],
  37: [0, 38],
  38: [0, 39],
  39: [0, 37],
  42: [0, 43],
  43: [0, 42],
  82: [0, 83],
  83: [0, 82],
  133: [1, 6],
  134: [1, 5],
  204: [1, 78],
  205: [1, 79],
  206: [1, 76],
  207: [1, 77],
  252: [2, 4],
  253: [2, 5],
  254: [2, 6],
  255: [2, 7]
}

export const SOUND_POSITIONS = 256

export function soundAt(position: number): SoundId {
  const m = MOVED_215[position]
  return m ? { bank: m[0], number: m[1] } : { bank: position >> 7, number: position & 127 }
}

const byId = new Map<string, number>()
for (let p = 0; p < SOUND_POSITIONS; p++) {
  const id = soundAt(p)
  byId.set(`${id.bank}:${id.number}`, p)
}

/** Panel list position (0-based) of a sound ID, or null if the ID is not in the list. */
export function positionOf(bank: number, number: number): number | null {
  return byId.get(`${bank}:${number}`) ?? null
}

export function soundLabel(bank: number, number: number): string {
  const p = positionOf(bank, number)
  return p === null ? `ID ${bank}:${number}` : `Sound ${String(p + 1).padStart(3, '0')}`
}
