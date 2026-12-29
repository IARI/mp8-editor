import { expect, it } from 'vitest'
import { applyField } from './edit'
import { compositeOffsets } from './layout'
import { forSlot, pedalTarget, setPedalTarget } from './pedal'
import { RECORD_SIZE, getName } from './sysex'

it('keeps any slot, or none, in the two unused bytes', () => {
  const r = new Uint8Array(RECORD_SIZE).fill(127)
  expect(pedalTarget(r)).toBe(null)
  for (let slot = 0; slot < 256; slot++) {
    setPedalTarget(r, slot)
    expect(pedalTarget(r)).toBe(slot)
    expect(r.every((b) => b < 128)).toBe(true)
  }
  // The same bytes as in the test of the MP8's code: 6-8-C.
  setPedalTarget(r, 190)
  expect([r[78], r[79]]).toEqual([1, 62])
  setPedalTarget(r, null)
  expect(r.every((b) => b === 127)).toBe(true)
  expect(() => setPedalTarget(r, 256)).toThrow()
})

it('can be set by name, and is one unit', () => {
  const r = new Uint8Array(RECORD_SIZE).fill(127)
  expect(applyField(r, 'global.pedalTarget', '6-8-C').label).toContain('6-8-C')
  expect(pedalTarget(r)).toBe(190)
  applyField(r, 'global.pedalTarget', 'next')
  expect(pedalTarget(r)).toBe(null)
  expect(() => applyField(r, 'global.pedalTarget', '9-1-A')).toThrow()
  expect(compositeOffsets(79)).toEqual([78, 79])
  const copy = forSlot(r, 'Name', 3)
  expect([getName(copy), pedalTarget(copy), pedalTarget(r)]).toEqual(['Name', 3, null])
})
