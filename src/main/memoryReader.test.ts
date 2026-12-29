import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'vitest'
import { setupAddress } from '../shared/mp8/memory'
import { RECORD_SIZE, parseDump } from '../shared/mp8/sysex'
import { checksum, pack7 } from './firmware/codec'
import { MemoryReader, type ReaderPort } from './memoryReader'

/** Answers like the MP8 with our firmware; `mangle` can damage or lose the nth answer. */
class Piano extends EventEmitter implements ReaderPort {
  asked = 0
  constructor(private mangle: (a: Uint8Array, n: number) => Uint8Array | null = (a) => a) {
    super()
  }
  isBusy = (): boolean => false
  async sendRaw(m: Uint8Array): Promise<number> {
    const address = m.slice(6, 11).reduce((a, b) => a * 128 + b, 0)
    const data = new Uint8Array(m[11] * 128 + m[12]).fill((address / 16) & 0x7f)
    const body = [...m.slice(6, 13), ...pack7(data)]
    const answer = Uint8Array.of(...m.slice(0, 5), 0x11, ...body, 0, 0xf7)
    answer[answer.length - 2] = checksum(Uint8Array.from(body))
    const out = this.mangle(answer, this.asked++)
    if (out) setTimeout(() => this.emit('sysex', out), 1)
    return 0
  }
}

test('setups sit in two flash sectors', () => {
  assert.equal(setupAddress(0), 0x750000)
  assert.equal(setupAddress(127), 0x750000 + 127 * RECORD_SIZE)
  assert.equal(setupAddress(128), 0x760000)
  assert.throws(() => setupAddress(256))
})

test('reads slots in order, and asks again when an answer is damaged or lost', async () => {
  const piano = new Piano((a, n) => {
    if (n === 1) return null
    if (n === 3) a[40] ^= 1
    return a
  })
  const reader = new MemoryReader(piano, 20)
  const slots = [190, 3, 128]
  const [one, two] = await Promise.all([reader.readSetups(slots), reader.readSetups([5])])
  assert.deepEqual(
    [...one, ...two].map((r) => [r.length, r[0]]),
    [...slots, 5].map((s) => [RECORD_SIZE, (setupAddress(s) / 16) & 0x7f])
  )
  assert.equal(piano.asked, 6)
  assert.equal(piano.listenerCount('sysex'), 0)
})

test('builds the dumps that the MP8 would send', async () => {
  const reader = new MemoryReader(new Piano(), 20)
  const current = parseDump(await reader.readDump('current'))
  assert.equal(current.kind, 'current')
  assert.equal(current.channel, (0xe15855 / 16) & 0x0f)
  assert.equal(current.records[0][0], (0xe15586 / 16) & 0x7f)
  const reading = reader.readDump('all')
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(reader.isBusy(), true)
  const all = parseDump(await reading)
  assert.equal(reader.isBusy(), false)
  assert.deepEqual(
    all.records.map((r) => r[0]),
    all.records.map((_, i) => (setupAddress(i) / 16) & 0x7f)
  )
})

test('says so when nobody answers', async () => {
  const reader = new MemoryReader(new Piano(() => null), 1)
  await assert.rejects(reader.readSetups([1]), /does not answer.*V2\.15Y/)
})
