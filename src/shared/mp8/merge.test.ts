import { existsSync, readFileSync } from 'fs'
import { resolve } from 'path'
import { describe, expect, it } from 'vitest'
import { getName, parseDump } from './sysex'
import { mergeSetup } from './merge'
import { SECTIONS, readField } from './layout'

const captures = resolve(__dirname, '../../../captures')
const allFile = resolve(captures, 'MP8-DumpAll-2026-12-20-original.syx')
const curFile = resolve(captures, 'MP8-DumpCurrent-Afrika-2026-12-20.syx')

describe('mergeSetup', () => {
  it('applies only bytes the source changed and keeps target-only changes', () => {
    const base = new Uint8Array(432).fill(10)
    const source = base.slice()
    const target = base.slice()
    source[100] = 20 // edit only in source -> applied
    target[200] = 30 // edit only in target -> kept
    source[300] = 40 // both changed differently -> conflict, target wins
    target[300] = 50
    source[5] = 65 // name bytes are never carried over
    const r = mergeSetup(base, source, target)
    expect(r.record[100]).toBe(20)
    expect(r.record[200]).toBe(30)
    expect(r.record[300]).toBe(50)
    expect(r.record[5]).toBe(10)
    expect(r.conflicts).toEqual([{ offset: 300, base: 10, source: 40, target: 50 }])
    expect(mergeSetup(base, source, target, { 300: 'source' }).record[300]).toBe(40)
  })
})

describe.skipIf(!existsSync(allFile) || !existsSync(curFile))('Afrika -> Afrika Solo', () => {
  it('carries Afrika edits into Afrika Solo but keeps its zones and name', () => {
    const stored = parseDump(new Uint8Array(readFileSync(allFile))).records
    const edited = parseDump(new Uint8Array(readFileSync(curFile))).records[0]
    const r = mergeSetup(stored[190], edited, stored[189])
    expect(getName(r.record)).toBe('Afrika Solo')
    expect(r.applied).toHaveLength(23)
    expect(r.conflicts.map((c) => c.offset)).toEqual([16])
    const on = (id: string) => {
      const s = SECTIONS.find((x) => x.id === id)!
      return readField(
        r.record,
        s,
        s.fields.find((f) => f.key === 'on')!
      )
    }
    expect([on('int1'), on('int2'), on('int3'), on('int4')]).toEqual([0, 0, 1, 1])
  })
})
