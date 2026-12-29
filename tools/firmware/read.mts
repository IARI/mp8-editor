/**
 * Reads memory of an MP8 that runs our firmware, through the running editor:
 *
 *   node tools/firmware/read.mts <address> <length> <new file>     e.g. 0x7fc000 0x4000 boot.bin
 */
import { existsSync, writeFileSync } from 'node:fs'
import { sha256 } from '../../src/main/firmware/codec.ts'
import { READ_SIZE, readAnswer, readRequest } from '../../src/main/firmware/requests.ts'
import { run } from '../agent/client.mts'

interface Log {
  messages: { hex: string }[]
  next: number
}

const BATCH = 16
const TRIES = 3
const [start, size] = process.argv.slice(2, 4).map(Number)
const file = process.argv[4]
if (!Number.isInteger(start) || !(size > 0) || !file) throw new Error('usage: address length file')
if (existsSync(file)) throw new Error(`${file} already exists`)

const out = new Uint8Array(size)
let todo: number[] = []
for (let at = 0; at < size; at += READ_SIZE) todo.push(at)
const lengthAt = (at: number): number => Math.min(READ_SIZE, size - at)

for (let round = 0; todo.length && round < TRIES; round++) {
  const missing: number[] = []
  for (let i = 0; i < todo.length; i += BATCH) {
    let open = todo.slice(i, i + BATCH)
    let { next } = (await run('midi_messages', { limit: 1 })) as Log
    await run('midi_send', {
      messages: open.map((at) =>
        Buffer.from(readRequest(start + at, lengthAt(at))).toString('hex')
      ),
      gapMs: 30
    })
    while (open.length) {
      const query = { after: next, direction: 'in', types: ['sysex'], limit: 500, waitMs: 2000 }
      const log = (await run('midi_messages', query)) as Log
      if (!log.messages.length) break
      next = log.next
      for (const { hex } of log.messages) {
        const m = Uint8Array.from(Buffer.from(hex.replace(/[^0-9a-f]/gi, ''), 'hex'))
        open = open.filter((at) => {
          const data = readAnswer(m, start + at, lengthAt(at))
          if (data) out.set(data, at)
          return !data
        })
      }
    }
    if (open.length === BATCH && !i && !round) throw new Error('The MP8 does not answer')
    missing.push(...open)
  }
  todo = missing
}
if (todo.length) throw new Error(`${todo.length} parts did not arrive; nothing saved`)
writeFileSync(file, out)
console.log(`${file}: ${size} bytes, sha256 ${sha256(out)}`)
