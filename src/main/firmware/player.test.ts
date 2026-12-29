import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'vitest'
import * as fw from './codec'
import { PATCHES } from './patches'
import { durationMs, play, type Clock } from './player'

const path = 'tools/firmware/images/MP8_PG215.mid' // copyrighted, so not in the repo
const have = existsSync(path)
const original = have ? new Uint8Array(readFileSync(path)) : new Uint8Array()

/** Time only passes while sleeping; `stall` adds a hiccup after the given send. */
function fakeClock(): Clock & { t: number } {
  return {
    t: 0,
    now() {
      return this.t
    },
    async sleep(ms) {
      this.t += ms
    }
  }
}

test.skipIf(!have)('sends the whole file byte for byte at 70 BPM', async () => {
  const update = fw.parse(original)
  const clock = fakeClock()
  const sent: { t: number; bytes: Uint8Array }[] = []
  await play(update, { send: (bytes) => void sent.push({ t: clock.t, bytes }) }, undefined, clock)

  assert.equal(sent.length, fw.PACKETS + 3)
  assert.ok(
    sent.every(({ bytes }) => bytes[0] === 0xf0 && bytes.indexOf(0xf7) === bytes.length - 1)
  )
  // Independent of the parser: the SysEx bytes must be the file's own, in order.
  let at = 0
  for (const { bytes } of sent) {
    const found = Buffer.from(original).indexOf(bytes.subarray(1), at)
    assert.ok(found > at)
    at = found + bytes.length - 1
  }
  assert.equal(at, original.length - 5) // only the end-of-track event is left (delta + FF 2F 00)
  const gaps = sent.slice(1).map((s, i) => s.t - sent[i].t)
  assert.ok(gaps[0] >= 3428 && gaps[1] >= 34285, 'start and erase pauses')
  assert.ok(gaps.slice(2).every((g) => g >= 419.6 && g <= 422))
  assert.ok(Math.abs(durationMs(update) - 400_000) < 1000)
})

test.skipIf(!have)('a stall is not caught up by sending faster', async () => {
  const update = fw.parse(original)
  const clock = fakeClock()
  const times: number[] = []
  const send = (): void => {
    times.push(clock.t)
    if (times.length === 100) clock.t += 5000
  }
  await play(update, { send }, undefined, clock)
  assert.ok(times.slice(1).every((t, i) => t - times[i] >= 419))
})

test.skipIf(!have)('a failing port stops the transfer', async () => {
  let n = 0
  const send = (): void => {
    if (++n === 10) throw new Error('port gone')
  }
  await assert.rejects(play(fw.parse(original), { send }, undefined, fakeClock()), /port gone/)
  assert.equal(n, 10)
})

test.skipIf(!have)('every patch builds, and changes only what it lists', () => {
  const image = fw.extract(original)
  for (const patch of PATCHES) {
    const patched = fw.extract(fw.rebuild(original, fw.applyPatches(image, [patch])))
    for (const [i, b] of patched.entries()) {
      const edit = patch.edits.find(
        (e) => i >= e.at - fw.RUN_BASE && i < e.at - fw.RUN_BASE + e.to.length
      )
      assert.equal(b, edit ? edit.to[i - (edit.at - fw.RUN_BASE)] : image[i])
    }
    assert.throws(() => fw.applyPatches(patched, [patch]), /does not fit/)
  }
})

test.skipIf(!have)('version-mark only changes the two version texts', () => {
  const image = fw.extract(original)
  const patched = fw.applyPatches(
    image,
    PATCHES.filter((p) => p.id === 'version-mark')
  )
  const changed = [...image.keys()]
    .filter((i) => image[i] !== patched[i])
    .map((i) => i + fw.RUN_BASE)
  assert.ok(changed.length > 0)
  // Only the two version texts: 16 characters, then the first 8 of the next line.
  assert.deepEqual(
    changed.filter((at) => at < 0xfd1c70 || at >= 0xfd1c88),
    []
  )
  const a = fw.parse(original).messages
  const b = fw.parse(fw.rebuild(original, patched)).messages
  const differs = a.filter((m, i) => !Buffer.from(m.bytes).equals(b[i].bytes))
  assert.equal(differs.length, 1)
  assert.deepEqual(
    a.map((m) => m.tick),
    b.map((m) => m.tick)
  )
})

test.skipIf(!have)('all patches can be combined', () => {
  fw.rebuild(original, fw.applyPatches(fw.extract(original), PATCHES))
})
