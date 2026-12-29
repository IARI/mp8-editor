import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { LibraryEntry } from '@shared/api'
import { COMMANDS, parseCommand } from '@shared/agent'
import {
  RECORD_SIZE,
  buildCurrentDump,
  getName,
  parseDump,
  setName,
  type ParsedDump
} from '@shared/mp8/sysex'
import { useAgentCommands } from './agent'
import { useSession } from './stores/session'

const entry = (file: string, kind: 'all' | 'current'): LibraryEntry => ({
  file,
  kind,
  source: 'mp8',
  size: 0,
  mtime: 1,
  channel: 0
})
const makeStored = (): Uint8Array[] =>
  Array.from({ length: 256 }, (_, i) => {
    const r = new Uint8Array(RECORD_SIZE)
    setName(r, i === 190 ? 'Afrika' : `Setup ${i}`)
    return r
  })

let sent: ParsedDump[]
let files: Record<string, Uint8Array>
let command: (name: string, input?: unknown) => Promise<any>

describe('agent commands in the editor window', () => {
  beforeEach(async () => {
    vi.useFakeTimers()
    sent = []
    files = {}
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined })
    vi.stubGlobal('window', {
      mp8: {
        songs: { load: async () => null, save: async () => undefined },
        library: {
          list: async () => [entry('dump.syx', 'current'), entry('written.syx', 'all')],
          read: async (f: string) => files[f]
        },
        midi: {
          sendCurrent: async (b: Uint8Array) => void sent.push(parseDump(b)),
          readSetups: async () => {
            throw new Error('no answer') // Kawai's firmware
          },
          writeAll: async (b: Uint8Array) => {
            sent.push(parseDump(b))
            return { file: 'written.syx', ms: 1 }
          }
        }
      }
    })
    setActivePinia(createPinia())
    const session = useSession()
    session.live = false
    await session.loadSongs()
    await session.loadBase(entry('all.syx', 'all'), makeStored())
    session.openSlot(0)
    const run = useAgentCommands()
    command = async (name, input) => {
      const reply = await run(name, parseCommand(name, input))
      if (!reply.ok) throw new Error(reply.error)
      return reply.result
    }
  })
  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('has a handler for every command that runs in the window', async () => {
    const run = useAgentCommands()
    for (const [name, def] of Object.entries(COMMANDS)) {
      if ('main' in def) continue
      const reply = await run(name, {})
      if (!reply.ok) expect(reply.error).not.toContain('Unknown command')
    }
  })

  it('sends a test dump without touching the setup, and checks what comes back', async () => {
    const source = { slot: '6-8-C', bytes: { 78: 1, 79: 2 } }
    await command('buffer_send', { source, name: 'AGENT TEST' })
    const [record] = sent[0].records
    expect(sent[0].kind).toBe('current')
    expect([getName(record), record[78], record[79]]).toEqual(['AGENT TEST', 1, 2])
    expect(useSession().pending).toEqual([])

    files['dump.syx'] = buildCurrentDump(record)
    const back = await command('setup_compare', { a: source, b: { file: 'latest' } })
    expect(back.differences.every((d: { what: string }) => d.what === 'Name')).toBe(true)
  })

  it('edits any slot as one undo step, or not at all', async () => {
    const edit = { slot: '6-8-C', fields: { 'int1.volume': 90, 'int1.keyHi': 'C5' } }
    expect((await command('setup_edit', edit)).differsFromStored).toHaveLength(2)
    await expect(
      command('setup_edit', { slot: '6-8-C', fields: { 'int1.volume': 1, 'int1.pan': 'x' } })
    ).rejects.toThrow('not valid')
    await command('undo')
    expect(useSession().pending).toEqual([])
    expect(useSession().undoStack).toEqual([])
  })

  it('writes only the chosen edits and never slots changed on the panel unasked', async () => {
    await command('setup_edit', { slot: 5, bytes: { 100: 1 } })
    await command('setup_edit', { slot: 6, bytes: { 100: 1 } })
    await command('mp8_write', { slots: [5] })
    expect([sent[0].records[5][100], sent[0].records[6][100]]).toEqual([1, 0])

    const panel = makeStored()
    panel[6][101] = 9
    await useSession().loadBase(entry('all2.syx', 'all'), panel)
    await expect(command('mp8_write')).rejects.toThrow('Changed on the MP8')
    expect(sent).toHaveLength(1)
  })
})
