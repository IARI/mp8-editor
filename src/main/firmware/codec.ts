/**
 * Reads and rebuilds Kawai's MP8 firmware update file (a Standard MIDI File full of SysEx).
 *
 * File: one track holding F0 40 7F 70 7F 7F <cmd> ... F7 messages:
 *   40          start
 *   01 ...      target address and length (never changed by this tool)
 *   03 <seq> <586 bytes> <checksum>   512 image bytes, packed 8-in-7
 *   7B          end
 *
 * `rebuild` patches only the data and checksum bytes of a pristine original, so the address, the
 * length, packet order and timing always stay Kawai's own.
 */
import { createHash } from 'node:crypto'
import type { FirmwareDisplay } from '../../shared/api'
import { SETTINGS, SETTINGS_SIZE } from '../../shared/mp8/memory.ts'
import type { FirmwarePatch } from './patches'

export const ORIGINAL_SHA256 = '8d8874088555ae102c4e31da2b2ecbc285521d0a50bdfddbb0d5eae4e3cc6aa8'
/** Kawai's file with all data and checksum bytes zeroed: addresses, order and timing. */
const FRAME_SHA256 = '02b46e7dc4b75dd52982081102cb134c483fce8f1e7b036dcc4ec5bc768b9e3d'
const DEFAULT_SETTINGS_SHA256 = '7f8a7c7cdd43f6523a18210016afc28091408b2cb105b094087111e542db8079'
const KAWAI_VERSION = 'V2.15'
/** Where the update is written, and where the same bytes run from (RAM copy). */
export const FLASH_BASE = 0x790000
export const RUN_BASE = 0xf90000
/** Kawai's "BOOT AREA" (the updater) starts here; the image must end exactly at it. */
export const BOOT_AREA = 0x7fc000
export const IMAGE_SIZE = 0x6c000
export const PACKET_SIZE = 512
export const PACKETS = IMAGE_SIZE / PACKET_SIZE

const HEADER = [0x40, 0x7f, 0x70, 0x7f, 0x7f]
/** 01, then the address (5 x 7 bit) and the length (3 x 7 bit), as in Kawai's 2.15 file. */
const TARGET = [0x01, 0x01, 0x03, 0x64, 0x00, 0x00, 0x00, 0x1b, 0x00, 0x00]
const PACKED_SIZE = 586

export interface Packet {
  /** File offset of the first packed data byte. */
  dataAt: number
  checksumAt: number
}

export interface Message {
  /** Position in the song, in MIDI ticks. */
  tick: number
  /** The complete SysEx, F0 to F7. */
  bytes: Uint8Array
}

export interface Update {
  ticksPerBeat: number
  /** Everything to send, in order: start, target, data packets, end. */
  messages: Message[]
  packets: Packet[]
}

export const sha256 = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex')

/** 7 data bytes become 1 byte of high bits (first byte in bit 6) plus 7 low halves. */
export function pack7(data: Uint8Array): Uint8Array {
  const out: number[] = []
  for (let i = 0; i < data.length; i += 7) {
    const group = data.subarray(i, i + 7)
    out.push(group.reduce((bits, b, j) => bits | ((b >> 7) << (6 - j)), 0))
    for (const b of group) out.push(b & 0x7f)
  }
  return Uint8Array.from(out)
}

export function unpack7(packed: Uint8Array): Uint8Array {
  const out: number[] = []
  for (let i = 0; i < packed.length; i += 8) {
    const low = packed.subarray(i + 1, i + 8)
    low.forEach((b, j) => out.push(b | (((packed[i] >> (6 - j)) & 1) << 7)))
  }
  return Uint8Array.from(out)
}

/** Makes the 7-bit sum of data plus checksum zero. */
export const checksum = (packed: Uint8Array): number => -packed.reduce((s, b) => s + b, 0) & 0x7f

const equals = (a: ArrayLike<number>, b: ArrayLike<number>): boolean =>
  a.length === b.length && Array.prototype.every.call(a, (v, i) => v === b[i])

/** Walks the MIDI file strictly: anything that is not exactly the known layout throws. */
export function parse(file: Uint8Array): Update {
  const fail = (why: string): never => {
    throw new Error(`Not a valid MP8 update file: ${why}`)
  }
  const ascii = (at: number): string => String.fromCharCode(...file.subarray(at, at + 4))
  const u32 = (at: number): number => new DataView(file.buffer, file.byteOffset).getUint32(at)
  if (file.length < 22 || ascii(0) !== 'MThd' || u32(4) !== 6 || ascii(14) !== 'MTrk')
    fail('no single-track MIDI header')
  if (22 + u32(18) !== file.length) fail('wrong track length')

  let at = 22
  const varLen = (): number => {
    let v = 0
    for (;;) {
      if (at >= file.length) fail('truncated')
      const b = file[at++]
      v = (v << 7) | (b & 0x7f)
      if (b < 0x80) return v
    }
  }
  const messages: { at: number; body: Uint8Array; tick: number }[] = []
  let tick = 0
  while (at < file.length) {
    tick += varLen()
    const status = file[at++]
    if (status === 0xff) at++
    else if (status !== 0xf0) fail(`unexpected event 0x${status?.toString(16)}`)
    const length = varLen()
    if (at + length > file.length) fail('truncated event')
    if (status === 0xf0) {
      const body = file.subarray(at, at + length)
      if (body[length - 1] !== 0xf7 || !equals(body.subarray(0, 5), HEADER)) fail('foreign SysEx')
      messages.push({ at, tick, body: body.subarray(5, length - 1) })
    }
    at += length
  }

  if (messages.length !== PACKETS + 3) fail(`${messages.length} messages`)
  if (!equals(messages[0].body, [0x40, 0x00])) fail('start message')
  if (!equals(messages[1].body, TARGET)) fail('target address or length differs from Kawai 2.15')
  if (!equals(messages[PACKETS + 2].body, [0x7b, 0x00])) fail('end message')
  const packets = messages.slice(2, -1).map(({ at, body }, i) => {
    if (body.length !== PACKED_SIZE + 3 || body[0] !== 0x03) fail(`packet ${i} shape`)
    if (body[1] !== (i & 0x7f)) fail(`packet ${i} sequence number`)
    if (body.some((b) => b > 0x7f)) fail(`packet ${i} has 8-bit data`)
    const packed = body.subarray(2, 2 + PACKED_SIZE)
    if (body[2 + PACKED_SIZE] !== checksum(packed)) fail(`packet ${i} checksum`)
    return { dataAt: at + 5 + 2, checksumAt: at + 5 + 2 + PACKED_SIZE }
  })
  return {
    ticksPerBeat: new DataView(file.buffer, file.byteOffset).getUint16(12),
    messages: messages.map(({ at, tick, body }) => ({
      tick,
      bytes: Uint8Array.of(0xf0, ...file.subarray(at, at + body.length + 6))
    })),
    packets
  }
}

export function extract(file: Uint8Array): Uint8Array {
  const image = new Uint8Array(IMAGE_SIZE)
  parse(file).packets.forEach((p, i) =>
    image.set(unpack7(file.subarray(p.dataAt, p.checksumAt)), i * PACKET_SIZE)
  )
  return image
}

/** Parts of the image that modified firmware must leave exactly as Kawai shipped them. */
export const PROTECTED: { what: string; start: number; end: number; sha256: string }[] = [
  {
    what: 'flash erase/write routines',
    start: 0xfb0000,
    end: 0xfb01de,
    sha256: 'ebdf844a54d7e8ba68ef92a4243919ec460a8c96ff50b6ef68c89b47d9709ae4'
  },
  {
    what: 'entry point and valid marker',
    start: 0xffbff8,
    end: 0xffc000,
    sha256: '0e0f3bec92292910530568cceeda793476d4947603161df3b10007018da7c39e'
  }
]

/**
 * Reads the image from an update file and checks that it is safe to send: apart from the firmware
 * itself, the file must be exactly Kawai's, and the protected parts must be untouched.
 */
export function verify(file: Uint8Array): Uint8Array {
  const frame = Uint8Array.from(file)
  for (const p of parse(file).packets) frame.fill(0, p.dataAt, p.checksumAt + 1)
  if (sha256(frame) !== FRAME_SHA256)
    throw new Error("Not a valid MP8 update file: it isn't built like Kawai's 2.15 file")
  const image = extract(file)
  for (const { what, start, end, sha256: expected } of PROTECTED)
    if (sha256(image.subarray(start - RUN_BASE, end - RUN_BASE)) !== expected)
      throw new Error(`This firmware changes the ${what}, which could make the MP8 unrecoverable`)
  return image
}

/**
 * The version screen (switched on with STORE held). The code that draws it (0xFB7C32) loads the
 * address of each line, so this also works when a change moves the text. Null if that code changed.
 */
export function readDisplay(image: Uint8Array): FirmwareDisplay | null {
  const line = (codeAt: number): string | null => {
    const at = codeAt - RUN_BASE
    if (image[at] !== 0x9f || image[at + 1] !== 0x85) return null // ldi:32 #address,r5
    const text = new DataView(image.buffer, image.byteOffset).getUint32(at + 2) - RUN_BASE
    if (text < 0 || text + 16 > image.length) return null
    const s = String.fromCharCode(...image.subarray(text, text + 16))
    return /^[ -~]+$/.test(s) ? s : null
  }
  const top = line(0xfb7cb4)
  const bottom = line(0xfb7cc4)
  if (!top || !bottom?.trim()) return null
  return {
    lines: [top, bottom],
    // The sound ROM versions are drawn over the rest of this line.
    otherVersion: line(0xfb7c5e)?.slice(0, 8).trim() || null,
    sameAsKawai: bottom.trim() === KAWAI_VERSION
  }
}

export function applyPatches(image: Uint8Array, patches: FirmwarePatch[]): Uint8Array {
  const out = Uint8Array.from(image)
  for (const { id, edits } of patches)
    for (const { at, from, to } of edits) {
      const offset = at - RUN_BASE
      if (from.length !== to.length) throw new Error(`Patch ${id} changes the size of the image`)
      if (!equals(out.subarray(offset, offset + from.length), from))
        throw new Error(`Patch ${id} does not fit at 0x${at.toString(16)}`)
      out.set(to, offset)
    }
  return out
}

/** Returns a copy of Kawai's original file carrying `image`, verified by reading it back. */
export function rebuild(original: Uint8Array, image: Uint8Array): Uint8Array {
  if (sha256(original) !== ORIGINAL_SHA256) throw new Error("Not Kawai's original 2.15 file")
  return replaceImage(original, image)
}

/**
 * Puts the user's system settings into an update file. The update also overwrites the flash sector
 * that holds them, with Kawai's defaults, so this is how they survive it. Null if the file doesn't
 * have these defaults there: then nobody knows how that firmware stores its settings.
 */
export function withSettings(file: Uint8Array, settings: Uint8Array): Uint8Array | null {
  if (settings.length !== SETTINGS_SIZE) throw new Error('Not a set of system settings')
  const image = verify(file)
  const at = SETTINGS - FLASH_BASE
  if (sha256(image.subarray(at, at + SETTINGS_SIZE)) !== DEFAULT_SETTINGS_SHA256) return null
  image.set(settings, at)
  return replaceImage(file, image)
}

function replaceImage(original: Uint8Array, image: Uint8Array): Uint8Array {
  if (image.length !== IMAGE_SIZE) throw new Error(`Image must be ${IMAGE_SIZE} bytes`)
  const out = Uint8Array.from(original)
  parse(original).packets.forEach((p, i) => {
    const packed = pack7(image.subarray(i * PACKET_SIZE, (i + 1) * PACKET_SIZE))
    out.set(packed, p.dataAt)
    out[p.checksumAt] = checksum(packed)
  })
  if (!equals(verify(out), image)) throw new Error('Read-back does not match the image')
  return out
}
