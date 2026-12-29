/**
 * Kawai MP8 System Exclusive codec.
 *
 * Verified against real dumps from an MP8 running firmware 1.30 (captures/):
 *   Dump Current: F0 40 <ch> 20 00 0E <432 bytes>       F7   (439 bytes total)
 *   Dump All:     F0 40 <ch> 21 00 0E <256 x 432 bytes> F7   (110,599 bytes total)
 *
 * Firmware 2.x adds "Dump All Sound", which reuses function 0x21 with a different body size:
 *   Dump All Sound: F0 40 <ch> 21 00 0E <256 x 52 bytes> F7    (13,319 bytes total)
 * Each 52-byte sound record starts with 02; bytes 8/9 are the bank/sound ID that this position
 * in the panel's sound list plays. Setups store that ID, not the list position.
 *
 * Kawai's firmware does not answer any request message we know of, so with it reads are always
 * started from the panel (SYSTEM > Dump). The editor's own firmware does answer; see
 * src/main/firmware/requests.ts. Sending a Dump Current to the MP8 replaces its edit buffer (not
 * the stored setup) and the MP8 re-loads it immediately.
 */

export const KAWAI_ID = 0x40
export const MP8_ID = 0x0e
export const FN_DUMP_CURRENT = 0x20
export const FN_DUMP_ALL = 0x21
export const RECORD_SIZE = 432
export const SETUP_COUNT = 256
export const HEADER_SIZE = 6
export const NAME_OFFSET = 2
export const NAME_LENGTH = 14
export const SOUND_RECORD_SIZE = 52
export const SOUND_COUNT = 256

export type DumpKind = 'current' | 'all' | 'sounds'

export interface ParsedDump {
  kind: DumpKind
  /** MIDI channel byte from the header (0 = channel 1). */
  channel: number
  /**
   * One record for a Dump Current, 256 setup records (slot order 1-1-A … 8-8-D) for a Dump All,
   * 256 sound records (52 bytes) for a Dump All Sound.
   */
  records: Uint8Array[]
}

export class DumpError extends Error {}

export function isMp8Dump(bytes: Uint8Array): boolean {
  return (
    bytes.length > HEADER_SIZE &&
    bytes[0] === 0xf0 &&
    bytes[1] === KAWAI_ID &&
    bytes[4] === 0x00 &&
    bytes[5] === MP8_ID &&
    (bytes[3] === FN_DUMP_CURRENT || bytes[3] === FN_DUMP_ALL)
  )
}

export function parseDump(bytes: Uint8Array): ParsedDump {
  if (bytes.length < HEADER_SIZE + 1 || bytes[0] !== 0xf0 || bytes[bytes.length - 1] !== 0xf7)
    throw new DumpError('Not a complete SysEx message')
  if (bytes[1] !== KAWAI_ID) throw new DumpError('Not a Kawai SysEx message')
  if (bytes[4] !== 0x00 || bytes[5] !== MP8_ID) throw new DumpError('Not an MP8 SysEx message')
  const channel = bytes[2]
  const body = bytes.subarray(HEADER_SIZE, bytes.length - 1)
  for (let i = 0; i < body.length; i++)
    if (body[i] > 0x7f) throw new DumpError(`Invalid data byte at offset ${i + HEADER_SIZE}`)

  const fn = bytes[3]
  if (fn === FN_DUMP_CURRENT) {
    if (body.length !== RECORD_SIZE)
      throw new DumpError(`Dump Current must hold ${RECORD_SIZE} bytes, got ${body.length}`)
    return { kind: 'current', channel, records: [body.slice()] }
  }
  if (fn === FN_DUMP_ALL && body.length === SOUND_RECORD_SIZE * SOUND_COUNT) {
    const records: Uint8Array[] = []
    for (let i = 0; i < SOUND_COUNT; i++)
      records.push(body.slice(i * SOUND_RECORD_SIZE, (i + 1) * SOUND_RECORD_SIZE))
    return { kind: 'sounds', channel, records }
  }
  if (fn === FN_DUMP_ALL) {
    if (body.length !== RECORD_SIZE * SETUP_COUNT)
      throw new DumpError(
        `Dump All must hold ${RECORD_SIZE * SETUP_COUNT} bytes, got ${body.length}`
      )
    const records: Uint8Array[] = []
    for (let i = 0; i < SETUP_COUNT; i++)
      records.push(body.slice(i * RECORD_SIZE, (i + 1) * RECORD_SIZE))
    return { kind: 'all', channel, records }
  }
  throw new DumpError(`Unknown MP8 function code 0x${fn.toString(16)}`)
}

function frame(fn: number, channel: number, body: Uint8Array): Uint8Array {
  for (let i = 0; i < body.length; i++)
    if (body[i] > 0x7f) throw new DumpError(`Invalid data byte at record offset ${i}`)
  const out = new Uint8Array(HEADER_SIZE + body.length + 1)
  out.set([0xf0, KAWAI_ID, channel & 0x0f, fn, 0x00, MP8_ID])
  out.set(body, HEADER_SIZE)
  out[out.length - 1] = 0xf7
  return out
}

export function buildCurrentDump(record: Uint8Array, channel = 0): Uint8Array {
  if (record.length !== RECORD_SIZE) throw new DumpError('Record must be 432 bytes')
  return frame(FN_DUMP_CURRENT, channel, record)
}

export function buildAllDump(records: Uint8Array[], channel = 0): Uint8Array {
  if (records.length !== SETUP_COUNT || records.some((r) => r.length !== RECORD_SIZE))
    throw new DumpError('Dump All needs 256 records of 432 bytes')
  const body = new Uint8Array(RECORD_SIZE * SETUP_COUNT)
  records.forEach((r, i) => body.set(r, i * RECORD_SIZE))
  return frame(FN_DUMP_ALL, channel, body)
}

export function getName(record: Uint8Array): string {
  let s = ''
  for (let i = 0; i < NAME_LENGTH; i++) s += String.fromCharCode(record[NAME_OFFSET + i])
  return s.trimEnd()
}

export function setName(record: Uint8Array, name: string): void {
  const clean = name
    .replace(/[^\x20-\x7e]/g, '?')
    .slice(0, NAME_LENGTH)
    .padEnd(NAME_LENGTH, ' ')
  for (let i = 0; i < NAME_LENGTH; i++) record[NAME_OFFSET + i] = clean.charCodeAt(i)
}

/**
 * Slot label as shown on the MP8 display: bank-number-variation, e.g. "6-8-C".
 * Record order is 1-1-A, 1-1-B, 1-1-C, 1-1-D, 1-2-A … (confirmed by the factory setups and by
 * Kawai's v2.10 release note naming setups 1-1-C/1-1-D as the "Concert Grand 2" ones).
 */
export function slotLabel(index: number): string {
  const bank = Math.floor(index / 32) + 1
  const number = (Math.floor(index / 4) % 8) + 1
  return `${bank}-${number}-${'ABCD'[index % 4]}`
}

/** Seconds the MP8's MIDI link needs for `bytes` (31,250 baud, 10 bits per byte). */
export function wireSeconds(bytes: number): number {
  return (bytes * 10) / 31250
}

export function diffOffsets(a: Uint8Array, b: Uint8Array): number[] {
  const out: number[] = []
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) out.push(i)
  return out
}
