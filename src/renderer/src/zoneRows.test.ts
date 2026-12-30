import { describe, expect, it } from 'vitest'
import { RECORD_SIZE } from '@shared/mp8/sysex'
import { GLOBAL_SECTION, SECTIONS, field, writeField } from '@shared/mp8/layout'
import { sectionOf, type Part } from '@shared/mp8/mirror'
import { ROWS, summarize } from './zoneRows'

function defaults(): Uint8Array {
  const r = new Uint8Array(RECORD_SIZE)
  for (const s of [GLOBAL_SECTION, ...SECTIONS])
    for (const f of s.fields) if (f.def !== undefined) writeField(r, s, f, f.def)
  return r
}
const put = (r: Uint8Array, part: Part, key: string, v: number): void => {
  const s = sectionOf(2, part)
  writeField(r, s, field(s, key), v)
}

describe('zone rows', () => {
  it('names existing fields', () => {
    for (const r of ROWS) {
      if (r.int) field(sectionOf(1, 'int'), r.int)
      if (r.ext) field(sectionOf(1, 'ext'), r.ext)
      if (r.zoneField) field(GLOBAL_SECTION, `${r.zoneField}1`)
    }
  })

  it('sums up only what is not neutral', () => {
    const r = defaults()
    expect(summarize(r, 2, 'Tone modify', ['int', 'ext'])).toEqual({ text: '–', differs: false })
    put(r, 'ext', 'cutoff', 78)
    expect(summarize(r, 2, 'Tone modify', ['int', 'ext'])).toEqual({
      text: 'Cutoff +14',
      differs: true
    })
    expect(summarize(r, 2, 'Tone modify', ['int']).text).toBe('–')
  })

  it('leaves out the velocity switch value while the switch is off', () => {
    const r = defaults()
    put(r, 'int', 'veloSwValue', 80)
    expect(summarize(r, 2, 'Velocity', ['int']).text).toBe('–')
    put(r, 'int', 'veloSwType', 1)
    expect(summarize(r, 2, 'Velocity', ['int']).text).toBe('Velocity switch Loud, Switch value 80')
  })

  it('says nothing for a group the zone does not use', () => {
    expect(summarize(defaults(), 2, 'MIDI out', ['int']).text).toBe('')
    expect(summarize(defaults(), 2, 'MIDI out', ['ext']).text).toBe('All')
    expect(summarize(defaults(), 2, 'Range', []).text).toBe('')
  })
})
