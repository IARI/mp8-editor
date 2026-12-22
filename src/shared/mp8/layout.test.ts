import { existsSync, readFileSync } from 'fs'
import { resolve } from 'path'
import { describe, expect, it } from 'vitest'
import { parseDump, RECORD_SIZE } from './sysex'
import {
  GLOBAL_SECTION,
  SECTIONS,
  field,
  fieldValue,
  formatValue,
  undecodedRels,
  writeField,
  zoneStateBytes
} from './layout'

const captures = resolve(__dirname, '../../../captures')
const file = resolve(captures, 'MP8v215-DumpAllSetup-2026-12-20-restored-verified.syx')
const have = existsSync(file)
const records = have ? parseDump(new Uint8Array(readFileSync(file))).records : []

describe('setup layout (Kawai data format 3.4)', () => {
  it('covers the record: 84 common + 4x43 internal + 4x44 external bytes', () => {
    expect(SECTIONS[0].span).toEqual([84, 127])
    expect(SECTIONS[3].span[1]).toBe(256)
    expect(SECTIONS[4].span).toEqual([256, 300])
    expect(SECTIONS[7].span[1]).toBe(RECORD_SIZE)
    // only the bytes Kawai marks reserved/undefined stay unnamed
    expect(undecodedRels(SECTIONS[0])).toEqual([2, 26, 37, 38])
    expect(undecodedRels(SECTIONS[4])).toEqual([29, 40, 41])
  })

  it('places the shared block at the same spot in internal and external zones', () => {
    for (const k of ['on', 'volume', 'pan', 'reverb', 'chorus', 'cutoff', 'release', 'ccD']) {
      expect(field(SECTIONS[4], k).rel - field(SECTIONS[0], k).rel).toBe(3)
    }
  })

  it('formats documented value encodings', () => {
    expect(formatValue(field(GLOBAL_SECTION, 'eqLo'), 52)).toBe('-12 dB')
    expect(formatValue(field(SECTIONS[0], 'transpose'), 76)).toBe('+12 st')
    expect(formatValue(field(SECTIONS[0], 'efxType'), 16)).toBe('Rotary 1')
    expect(formatValue(field(SECTIONS[0], 'efxType'), 127)).toBe('Sound default')
    expect(formatValue(field(GLOBAL_SECTION, 'ccNumB1'), 70)).toBe('70 Sustain level')
    expect(formatValue(field(GLOBAL_SECTION, 'reverbType'), 6)).toBe('Plate')
  })

  it('writes only bit 0 of the "send notes" byte', () => {
    const rec = new Uint8Array(RECORD_SIZE).fill(127)
    const f = field(SECTIONS[4], 'txKeyboard')
    writeField(rec, SECTIONS[4], f, 0)
    expect(rec[SECTIONS[4].base + f.rel]).toBe(126)
    expect(fieldValue(rec, SECTIONS[4], f)).toBe(0)
    writeField(rec, SECTIONS[4], f, 1)
    expect(rec[SECTIONS[4].base + f.rel]).toBe(127)
  })

  it('derives the section on bytes from zone mode and on', () => {
    const b = zoneStateBytes(2, 2, 1) // zone 2, MIDI only, on
    expect(b[22]).toBe(2)
    expect(b[26]).toBe(1)
    expect(b[SECTIONS[1].base + 5]).toBe(0)
    expect(b[SECTIONS[5].base + 8]).toBe(1)
    expect(Object.values(zoneStateBytes(1, 0, 0)).slice(2)).toEqual([0, 0])
  })
})

describe.skipIf(!have)('setup layout on a real firmware 2.15 dump', () => {
  it('keeps every value inside its documented range (or a known marker)', () => {
    const bad: string[] = []
    for (const [i, rec] of records.entries())
      for (const s of [GLOBAL_SECTION, ...SECTIONS])
        for (const f of s.fields) {
          const v = fieldValue(rec, s, f)
          const ok = (v >= f.min && v <= f.max) || f.special?.[v] !== undefined
          if (!ok && !f.bit0) bad.push(`slot ${i} ${s.id}.${f.key}=${v}`)
        }
    expect(bad).toEqual([])
  })

  it('section on == zone on && mode includes the part, for every zone', () => {
    for (const rec of records)
      for (let z = 1; z <= 4; z++) {
        const b = zoneStateBytes(z, rec[20 + z], rec[24 + z])
        for (const [o, v] of Object.entries(b)) expect(rec[Number(o)]).toBe(v)
      }
  })
})
