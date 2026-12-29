import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'vitest'
import { Answers, parseAnswer } from './answers'
import * as fw from './codec'
import { play, QUERY, TransferError, type Clock } from './player'

const path = 'tools/firmware/images/MP8_PG215.mid' // copyrighted, so not in the repo
const have = existsSync(path)
const file = have ? new Uint8Array(readFileSync(path)) : new Uint8Array()
const reply = (code: number): number[] => [0xf0, 0x40, 0x7f, 0x70, 0x7f, 0x7f, code, 0, 0xf7]

/** The MP8's updater, as read from its code: writes packets one after another, in any order. */
class Updater {
  flash = new Uint8Array(fw.IMAGE_SIZE)
  at = -1
  log: { t: number; sent: Uint8Array }[] = []
  readonly answers = new Answers()
  clock: Clock & { t: number } = {
    t: 0,
    now() {
      return this.t
    },
    async sleep(ms) {
      this.t += ms
    }
  }
  /** Changes a message on its way; null loses it. `n` counts all sends from 0. */
  constructor(
    private readonly wire: (m: Uint8Array, n: number) => Uint8Array | null = (m) => m,
    private readonly fault: { erase?: boolean; packet?: number; mute?: boolean } = {}
  ) {}
  send = (m: Uint8Array): void => {
    this.answers.clear()
    const n = this.log.push({ t: this.clock.t, sent: m }) - 1
    const got = this.wire(Uint8Array.from(m), n)
    if (got && !this.fault.mute) for (const code of this.react(got)) this.answers.add(reply(code))
  }
  private react(m: Uint8Array): number[] {
    if (m[6] === 0x00) return [0x7f]
    if (m[6] === 0x40) return [] // ignored by the real updater, too
    if (m[6] === 0x01) {
      if (this.fault.erase) return [0x7c, 0x7d]
      this.at = 0
      return [0x7c, 0x7f]
    }
    if (m[6] !== 0x03) return []
    if ((m.subarray(8, -1).reduce((s, b) => s + b, 0) & 0x7f) !== 0) return [0x7e]
    const data = fw.unpack7(m.subarray(8, -2))
    if (this.at < 0 || this.at / data.length === this.fault.packet) return [0x7c, 0x7d]
    this.flash.set(data.subarray(0, fw.PACKET_SIZE), this.at)
    this.at += fw.PACKET_SIZE
    return [0x7c, 0x7f]
  }
  link = {
    send: this.send,
    // No answer: don't really wait.
    answer: () => this.answers.next(0)
  }
}
const run = (u: Updater, onProgress?: (sent: number, resent: number) => void): Promise<void> =>
  play(fw.parse(file), u.link, onProgress, u.clock)
const damage = (m: Uint8Array): Uint8Array => {
  m[100] ^= 1
  return m
}

test('understands only the updater’s own answers', () => {
  assert.equal(parseAnswer(reply(0x7f)), 'ok')
  assert.equal(parseAnswer(reply(0x7e)), 'damaged')
  assert.equal(parseAnswer(reply(0x7d)), 'failed')
  assert.equal(parseAnswer(reply(0x7c)), null)
  assert.equal(parseAnswer([...reply(0x7f), 0]), null)
  assert.equal(parseAnswer([0x90, 60, 100]), null)
})

test('waits for an answer, and does not lose an early one', async () => {
  const a = new Answers()
  setTimeout(() => a.add(reply(0x7f)), 20)
  assert.equal(await a.next(2000), 'ok')
  assert.equal(await a.next(10), null)
  a.add(reply(0x7e))
  assert.equal(await a.next(10), 'damaged')
  a.add(reply(0x7f))
  a.clear()
  assert.equal(await a.next(10), null)
})

test.skipIf(!have)('a good transfer arrives complete, at Kawai’s pace', async () => {
  const u = new Updater()
  await run(u)
  assert.deepEqual(u.flash, fw.extract(file))
  assert.equal(u.log.length, fw.PACKETS + 4)
  assert.deepEqual(u.log[0].sent, QUERY)
  assert.ok(u.log.slice(4).every(({ t }, i) => t - u.log[i + 3].t >= 419))
})

test.skipIf(!have)('damaged packets are sent again, after the same pause', async () => {
  const u = new Updater((m, n) => ([5, 6, 300].includes(n) ? damage(m) : m))
  let resent = 0
  await run(u, (_, r) => (resent = r))
  assert.equal(resent, 3)
  assert.deepEqual(u.flash, fw.extract(file))
  assert.ok(u.log.slice(4).every(({ t }, i) => t - u.log[i + 3].t >= 419))
})

test.skipIf(!have)('stops when something can not be repaired', async () => {
  const fails = async (u: Updater, message: RegExp, sent: number): Promise<void> => {
    await assert.rejects(run(u), (e: TransferError) => {
      assert.match(e.message, message)
      assert.equal(e.unanswered, /does not answer/.test(e.message))
      return true
    })
    assert.equal(u.log.length, sent)
  }
  // Nobody there: only the harmless question was sent, so nothing is erased.
  await fails(new Updater(undefined, { mute: true }), /does not answer. Nothing was changed/, 1)
  await fails(new Updater(undefined, { erase: true }), /could not erase/, 3)
  await fails(new Updater(undefined, { packet: 10 }), /could not write data packet 11/, 14)
  await fails(new Updater((m, n) => (n === 21 ? null : m)), /did not confirm data packet 19/, 22)
  await fails(new Updater((m, n) => (n >= 5 ? damage(m) : m)), /damaged 6 times/, 11)
})

test.skipIf(!have)('without checking, answers do not matter', async () => {
  const u = new Updater(undefined, { mute: true })
  await play(fw.parse(file), { send: u.send }, undefined, u.clock)
  assert.equal(u.log.length, fw.PACKETS + 3)
})
