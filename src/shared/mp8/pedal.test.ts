import { expect, it } from 'vitest'
import { applyField } from './edit'
import { compositeOffsets } from './layout'
import { forSlot, pedalRole, pedalTarget, setPedalRole } from './pedal'
import { RECORD_SIZE, getName } from './sysex'

it('keeps any slot, or none, in the two unused bytes', () => {
  const r = new Uint8Array(RECORD_SIZE).fill(127)
  expect(pedalTarget(r)).toBe(null)
  for (let slot = 0; slot < 256; slot++) {
    setPedalRole(r, slot)
    expect(pedalTarget(r)).toBe(slot)
    expect(r.every((b) => b < 128)).toBe(true)
  }
  // The same bytes as in the test of the MP8's code: 6-8-C.
  setPedalRole(r, 190)
  expect([r[78], r[79]]).toEqual([1, 62])
  setPedalRole(r, null)
  expect(r.every((b) => b === 127)).toBe(true)
  expect(() => setPedalRole(r, 256)).toThrow()
})

it('can be set by name, and is one unit', () => {
  const r = new Uint8Array(RECORD_SIZE).fill(127)
  expect(applyField(r, 'global.pedalTarget', '6-8-C').label).toContain('6-8-C')
  expect(pedalTarget(r)).toBe(190)
  expect(applyField(r, 'global.pedalTarget', 'own').label).toContain('never')
  expect(pedalRole(r)).toBe('own')
  applyField(r, 'global.pedalTarget', 'system')
  expect(pedalRole(r)).toBe(null)
  applyField(r, 'global.pedalTarget', 'next')
  expect(pedalTarget(r)).toBe(null)
  expect(() => applyField(r, 'global.pedalTarget', '9-1-A')).toThrow()
  expect(compositeOffsets(79)).toEqual([78, 79])
  const copy = forSlot(r, 'Name', 3)
  expect([getName(copy), pedalTarget(copy), pedalTarget(r)]).toEqual(['Name', 3, null])
})

it('tells the three choices apart', () => {
  const r = new Uint8Array(RECORD_SIZE).fill(127)
  expect(pedalRole(r)).toBe(null)
  setPedalRole(r, 190)
  expect(pedalRole(r)).toBe(190)
  setPedalRole(r, 'own')
  // The byte that role.s looks for.
  expect([r[78], r[79]]).toEqual([2, 127])
  expect([pedalRole(r), pedalTarget(r)]).toEqual(['own', null])
  expect(pedalRole(forSlot(r, 'Copy', pedalRole(r)))).toBe('own')
  // Whatever else a byte could hold means: as SYSTEM says.
  for (let b = 3; b < 128; b++) {
    r[78] = b
    expect(pedalRole(r)).toBe(null)
  }
})
