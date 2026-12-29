import { describe, expect, it } from 'vitest'
import { MidiLog } from './midiLog'

const note = [0x90, 60, 100]

describe('MIDI log', () => {
  it('filters and continues without gaps', async () => {
    const log = new MidiLog()
    log.add('in', note)
    log.add('out', [0xf0, 0x7e, 0xf7])
    const first = await log.query({ limit: 10 })
    expect(first.messages.map((m) => m.type)).toEqual(['channel', 'sysex'])
    log.add('in', note)
    const more = await log.query({ after: first.next, limit: 10 })
    expect(more.messages.map((m) => m.seq)).toEqual([3])
    expect((await log.query({ direction: 'out', limit: 10 })).messages).toHaveLength(1)
  })

  it('waits for a matching new message only', async () => {
    const log = new MidiLog()
    log.add('in', new Uint8Array(439), { text: 'old', file: 'old.syx' })
    const waiting = log.query({ types: ['dump'], limit: 10 }, 5000)
    log.add('in', note)
    log.add('in', new Uint8Array(439), { text: 'Dump Current', file: 'new.syx' })
    expect((await waiting).messages.map((m) => m.file)).toEqual(['new.syx'])
  })

  it('gives up after the time limit or when the client goes away', async () => {
    const log = new MidiLog()
    expect((await log.query({ limit: 10 }, 5)).messages).toEqual([])
    const abort = new AbortController()
    const waiting = log.query({ limit: 10 }, 60_000, abort.signal)
    abort.abort()
    expect((await waiting).messages).toEqual([])
  })
})
