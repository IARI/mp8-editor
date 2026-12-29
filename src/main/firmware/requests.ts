/** Requests that the MP8 answers when it runs our `pc-requests` firmware change. */
import { SETTINGS_SIZE } from '../../shared/mp8/memory.ts'
import { BUTTONS } from '../../shared/mp8/panel.ts'
import { RECORD_SIZE, SETUP_COUNT } from '../../shared/mp8/sysex.ts'
import { checksum, pack7, unpack7 } from './codec.ts'

const HEADER = [0xf0, 0x7d, 0x4d, 0x50, 0x38] // private-use ID, "MP8"
/** "RST": the MP8 only restarts if a request ends with this. */
export const CONFIRM = [0x52, 0x53, 0x54]
/** Most bytes per read whose answer still fits the 64 bytes that the MIDI log keeps. */
export const READ_SIZE = 42

const addressAndLength = (address: number, length: number): number[] => [
  ...[28, 21, 14, 7, 0].map((s) => (address >>> s) & 0x7f),
  length >> 7,
  length & 0x7f
]

export const readRequest = (address: number, length: number): number[] => [
  ...HEADER,
  0x01,
  ...addressAndLength(address, length),
  0xf7
]

/** The data of an answer to exactly this read, or null for any other or a damaged message. */
export function readAnswer(m: Uint8Array, address: number, length: number): Uint8Array | null {
  const start = [...HEADER, 0x11, ...addressAndLength(address, length)]
  if (m.at(-1) !== 0xf7 || start.some((b, i) => m[i] !== b)) return null
  if (checksum(m.subarray(6, -2)) !== m.at(-2)) return null
  const data = unpack7(m.subarray(start.length, -2))
  return data.length === length ? data : null
}

/** Switches the MP8 off and on, so to speak; `update` starts it in update mode (USB). */
export const restartRequest = (update: boolean): number[] => [
  ...HEADER,
  0x03,
  update ? 1 : 0,
  ...CONFIRM,
  0xf7
]

/** Stores the system settings. The MP8 only uses them after a restart. */
export function storeSettingsRequest(settings: Uint8Array): number[] {
  if (settings.length !== SETTINGS_SIZE) throw new Error('Not a set of system settings')
  const packed = pack7(settings)
  return [...HEADER, 0x04, ...packed, checksum(packed), 0xf7]
}

const slotBytes = (slot: number): number[] => {
  if (!Number.isInteger(slot) || slot < 0 || slot >= SETUP_COUNT)
    throw new Error(`${slot} is not a slot`)
  return [slot >> 7, slot & 0x7f]
}

function setupRequest(command: number, slot: number, record: Uint8Array): number[] {
  if (record.length !== RECORD_SIZE || record.some((b) => b > 0x7f)) throw new Error('Not a setup')
  const body = [...slotBytes(slot), ...record]
  return [...HEADER, command, ...body, checksum(Uint8Array.from(body)), 0xf7]
}

/** Stores one setup permanently, like the STORE button. */
export const storeSetupRequest = (slot: number, record: Uint8Array): number[] =>
  setupRequest(0x05, slot, record)

/** Plays a setup as if it was stored in this slot, without storing it. */
export const playSetupRequest = (slot: number, record: Uint8Array): number[] =>
  setupRequest(0x08, slot, record)

/** Goes to a stored setup. */
export const chooseRequest = (slot: number): number[] => [
  ...HEADER,
  0x06,
  0x00,
  ...slotBytes(slot),
  0xf7
]

/** The foot switch goes down or up. */
export const pedalRequest = (down: boolean): number[] => [...HEADER, 0x06, 0x01, down ? 1 : 0, 0xf7]

/** A button on the panel goes down or up; codes in shared/mp8/panel.ts. */
export function buttonRequest(code: number, down: boolean): number[] {
  if (!Object.values(BUTTONS).includes(code)) throw new Error('The MP8 has no such button')
  return [...HEADER, 0x06, 0x02, code, down ? 1 : 0, 0xf7]
}

/** From now on, the MP8 tells when it goes to another setup. Off again after every start. */
export const REPORTS_ON = [...HEADER, 0x07, 0x01, 0xf7]

/** True for the message it sends then. Read the panel to see what it plays. */
export const isReport = (m: Uint8Array): boolean =>
  m.length === 10 && [...HEADER, 0x12].every((b, i) => m[i] === b)
