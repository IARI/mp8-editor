import { existsSync, readFileSync } from 'fs'
import { resolve } from 'path'
import { describe, expect, it } from 'vitest'
import {
  buildAllDump,
  buildCurrentDump,
  diffOffsets,
  getName,
  parseDump,
  setName,
  slotLabel
} from './sysex'
import { SECTIONS, readField } from './layout'

const captures = resolve(__dirname, '../../../captures')
const haveCaptures = [
  'MP8-DumpAll-2026-12-20-original.syx',
  'MP8-DumpCurrent-Afrika-2026-12-20.syx'
].every((f) => existsSync(resolve(captures, f)))
const read = (f: string) =>
  haveCaptures ? new Uint8Array(readFileSync(resolve(captures, f))) : new Uint8Array()
const all = read('MP8-DumpAll-2026-12-20-original.syx')
const cur = read('MP8-DumpCurrent-Afrika-2026-12-20.syx')

const field = (rec: Uint8Array, sectionId: string, key: string) => {
  const s = SECTIONS.find((x) => x.id === sectionId)!
  return readField(
    rec,
    s,
    s.fields.find((f) => f.key === key)!
  )
}

describe.skipIf(!haveCaptures)('MP8 SysEx codec on real dumps', () => {
  it('parses Dump All into 256 named setups in slot order', () => {
    const d = parseDump(all)
    expect(d.kind).toBe('all')
    expect(d.channel).toBe(0)
    expect(d.records).toHaveLength(256)
    expect(getName(d.records[0])).toBe('GrandPno1+Str1')
    expect(getName(d.records[190])).toBe('Afrika')
    expect(slotLabel(190)).toBe('6-8-C')
    expect(slotLabel(2)).toBe('1-1-C')
    expect(slotLabel(255)).toBe('8-8-D')
  })

  it('round-trips both dump kinds byte for byte', () => {
    expect(buildAllDump(parseDump(all).records)).toEqual(all)
    expect(buildCurrentDump(parseDump(cur).records[0])).toEqual(cur)
  })

  it('decodes the external sections as the MP8 transmitted them', () => {
    const rec = parseDump(cur).records[0]
    // values the MP8 sent as CC/PC on channels 1 and 2 after loading this dump
    expect(field(rec, 'ext1', 'channel')).toBe(0)
    expect(field(rec, 'ext1', 'program')).toBe(0x26)
    expect(field(rec, 'ext1', 'bankMsb')).toBe(0x79)
    expect(field(rec, 'ext1', 'volume')).toBe(0x4f)
    expect(field(rec, 'ext1', 'cutoff')).toBe(0x3f)
    expect(field(rec, 'ext2', 'program')).toBe(0x3f)
    expect(field(rec, 'ext2', 'cutoff')).toBe(0x4e)
    expect(field(rec, 'ext2', 'attack')).toBe(0x0f)
    expect(field(rec, 'ext4', 'channel')).toBe(3)
    expect(field(rec, 'ext4', 'bankMsb')).toBe(0x5f)
  })

  it('edits the name without touching other bytes', () => {
    const rec = parseDump(cur).records[0]
    const copy = rec.slice()
    setName(copy, 'TEST')
    expect(getName(copy)).toBe('TEST')
    expect(diffOffsets(rec, copy).every((o) => o >= 2 && o < 16)).toBe(true)
  })

  it('rejects truncated data', () => {
    expect(() => parseDump(all.subarray(0, 5000))).toThrow()
  })
})
