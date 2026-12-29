import assert from 'node:assert/strict'
import { test } from 'vitest'
import { BUTTONS } from '../../shared/mp8/panel'
import { checkRawMessage } from '../../shared/mp8/raw'
import { checksum, pack7 } from './codec'
import {
  READ_SIZE,
  REPORTS_ON,
  buttonRequest,
  chooseRequest,
  isReport,
  pedalRequest,
  playSetupRequest,
  readAnswer,
  readRequest,
  restartRequest,
  storeSettingsRequest,
  storeSetupRequest
} from './requests'

const answer = (address: number, data: Uint8Array): Uint8Array => {
  const body = [...readRequest(address, data.length).slice(6, -1), ...pack7(data)]
  return Uint8Array.of(
    0xf0,
    0x7d,
    0x4d,
    0x50,
    0x38,
    0x11,
    ...body,
    checksum(Uint8Array.from(body)),
    0xf7
  )
}

test('reads the answer to its own request only', () => {
  const data = Uint8Array.from({ length: READ_SIZE }, (_, i) => (i * 91 + 130) & 0xff)
  const m = answer(0x7fc000, data)
  assert.ok(m.length <= 64)
  assert.deepEqual(readAnswer(m, 0x7fc000, READ_SIZE), data)
  assert.equal(readAnswer(m, 0x7fc02a, READ_SIZE), null)
  for (let i = 0; i < m.length; i++) {
    const damaged = Uint8Array.from(m)
    damaged[i] ^= 1
    assert.equal(readAnswer(damaged, 0x7fc000, READ_SIZE), null)
  }
})

test('requests look as the firmware expects them', () => {
  const m = readRequest(0x7fc000, 256)
  assert.equal(Buffer.from(m).toString('hex'), 'f07d4d50380100037f00000200f7')
  checkRawMessage(Uint8Array.from(m), false)
  // Hangs an MP8 with V2.15Y.
  assert.throws(() =>
    checkRawMessage(Uint8Array.of(0xf0, 0x7d, 0x4d, 0x50, 0x38, 0x02, 0x00, 0xf7), false)
  )
  assert.throws(() => checkRawMessage(Uint8Array.of(0xf0, 0x7d, 0x01, 0xf7), true))
  assert.throws(() =>
    checkRawMessage(Uint8Array.of(0xf0, 0x7d, 0x4d, 0x50, 0x38, 0x03, 0xf7), true)
  )
})

test('restart and settings requests: as in the firmware, and never sent as raw messages', () => {
  const hex = (m: number[]): string => Buffer.from(m).toString('hex')
  assert.equal(hex(restartRequest(false)), 'f07d4d50380300525354f7')
  assert.equal(hex(restartRequest(true)), 'f07d4d50380301525354f7')
  const store = storeSettingsRequest(new Uint8Array(328).fill(0x91))
  assert.equal(store.length, 0x17f) // settings.s checks this
  assert.equal(store.slice(6, -1).reduce((a, b) => a + b, 0) & 0x7f, 0)
  for (const m of [restartRequest(false), restartRequest(true), store])
    assert.throws(() => checkRawMessage(Uint8Array.from(m), true))
})

test('setup and foot switch requests look as the firmware expects them', () => {
  const m = storeSetupRequest(188, new Uint8Array(432).fill(1))
  assert.equal(m.length, 442) // store.s checks this
  assert.deepEqual(m.slice(5, 8), [0x05, 1, 60])
  assert.equal(m.slice(6, -1).reduce((a, b) => a + b) & 0x7f, 0)
  assert.deepEqual(
    playSetupRequest(188, new Uint8Array(432).fill(1)),
    m.map((b, i) => (i === 5 ? 0x08 : b))
  )
  assert.throws(() => storeSetupRequest(256, new Uint8Array(432)), /not a slot/)
  assert.throws(() => storeSetupRequest(0, new Uint8Array(432).fill(128)), /Not a setup/)
  const hex = (b: number[]): string => Buffer.from(b).toString('hex')
  assert.equal(hex(chooseRequest(208)), 'f07d4d503806000150f7')
  assert.equal(hex(pedalRequest(true)), 'f07d4d5038060101f7')
  assert.equal(hex(pedalRequest(false)), 'f07d4d5038060100f7')
  // As raw messages only on purpose; storing never.
  checkRawMessage(Uint8Array.from(pedalRequest(true)), true)
  assert.throws(() => checkRawMessage(Uint8Array.from(pedalRequest(true)), false))
  assert.throws(() => checkRawMessage(Uint8Array.from(m), true))
  assert.throws(() =>
    checkRawMessage(Uint8Array.of(0xf0, 0x7d, 0x4d, 0x50, 0x38, 0x05, 0xf7), true)
  )
})

test('button requests only name buttons that exist', () => {
  assert.equal(Buffer.from(buttonRequest(0x15, true)).toString('hex'), 'f07d4d503806021501f7')
  // These hang the MP8.
  for (const code of [0x24, 0x25, 0x26, 0x27, 0x30])
    assert.throws(() => buttonRequest(code, true), /no such button/)
  assert.equal(new Set(Object.values(BUTTONS)).size, 44)
})

test('recognizes reports', () => {
  assert.equal(Buffer.from(REPORTS_ON).toString('hex'), 'f07d4d50380701f7')
  assert.ok(isReport(Uint8Array.from([0xf0, 0x7d, 0x4d, 0x50, 0x38, 0x12, 1, 60, 1, 0xf7])))
  assert.ok(!isReport(Uint8Array.from([0xf0, 0x7d, 0x4d, 0x50, 0x38, 0x11, 1, 60, 1, 0xf7])))
})
