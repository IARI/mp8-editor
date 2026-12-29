import { FN_DUMP_ALL, FN_DUMP_CURRENT, KAWAI_ID } from './sysex'
import { CC_NAMES, ccName, noteName } from './layout'

/** Too short for a setup dump, also in the older Kawai formats that the MP8 still accepts. */
const MAX_SYSEX = 64
const FN_FIRMWARE_UPDATE = 0x70
/** Reading memory. The dump request (02) is left out: it hangs an MP8 with firmware V2.15Y. */
const OWN_READ = [0x7d, 0x4d, 0x50, 0x38, 0x01]
/** Choosing setups and the foot switch, for testing exact timing; else use mp8_remote. */
const OWN_REMOTE = [0x7d, 0x4d, 0x50, 0x38, 0x06]

/**
 * Decides which raw messages may go to the MP8; throws for all others. Bulk data and firmware
 * updates can overwrite its memory, so they never pass here.
 */
export function checkRawMessage(m: Uint8Array, experimental: boolean): void {
  const status = m[0] ?? 0
  if (status >= 0x80 && status < 0xf0) {
    const type = status & 0xf0
    const length = type === 0xc0 || type === 0xd0 ? 2 : 3
    if (m.length !== length || m.subarray(1).some((b) => b > 0x7f))
      throw new Error('Not exactly one complete channel message')
    return
  }
  if (status !== 0xf0) throw new Error('Only channel messages and SysEx can be sent')
  if (m.length < 3 || m.at(-1) !== 0xf7 || m.subarray(1, -1).some((b) => b > 0x7f))
    throw new Error('Not exactly one complete SysEx message')
  if (m.length > MAX_SYSEX) throw new Error(`Raw SysEx is limited to ${MAX_SYSEX} bytes`)
  if (m[1] === 0x7e || m[1] === 0x7f) return
  const starts = (prefix: number[]): boolean => prefix.every((b, i) => m[i + 1] === b)
  if (starts(OWN_READ) || (experimental && starts(OWN_REMOTE))) return
  if (m[1] !== KAWAI_ID) throw new Error('Only universal and Kawai SysEx can be sent')
  // F0 40 <channel> <function> …; update messages use F0 40 7F 70.
  if (m[2] > 0x0f || m[3] === FN_FIRMWARE_UPDATE)
    throw new Error('Firmware update messages are never sent')
  if (m[3] === FN_DUMP_CURRENT || m[3] === FN_DUMP_ALL)
    throw new Error('Use buffer_send or mp8_write for setup dumps')
  if (!experimental) throw new Error('Kawai SysEx with unknown effect needs `experimental`')
}

/** Short text for the MIDI log. */
export function describeMessage(m: ArrayLike<number>): string {
  const type = m[0] & 0xf0
  const ch = `ch ${(m[0] & 0x0f) + 1}`
  switch (type) {
    case 0x80:
      return `Note off ${noteName(m[1])}, ${ch}`
    case 0x90:
      return m[2]
        ? `Note on ${noteName(m[1])} velocity ${m[2]}, ${ch}`
        : `Note off ${noteName(m[1])}, ${ch}`
    case 0xa0:
      return `Key pressure ${noteName(m[1])} ${m[2]}, ${ch}`
    case 0xb0:
      return `${CC_NAMES[m[1]] ? 'CC ' : ''}${ccName(m[1])} = ${m[2]}, ${ch}`
    case 0xc0:
      return `Program change ${m[1] + 1}, ${ch}`
    case 0xd0:
      return `Channel pressure ${m[1]}, ${ch}`
    case 0xe0:
      return `Pitch bend ${m[1] + (m[2] << 7) - 8192}, ${ch}`
  }
  return m[0] === 0xf0 ? `SysEx, ${m.length} bytes` : 'System message'
}
