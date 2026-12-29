import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'vitest'
import * as fw from './codec'
import { PATCHES } from './patches'
import { SETTINGS, SETTINGS_SIZE } from '../../shared/mp8/memory'

const path = 'tools/firmware/images/MP8_PG215.mid' // copyrighted, so not in the repo
const have = existsSync(path)
const original = have ? new Uint8Array(readFileSync(path)) : new Uint8Array()

test('8-in-7 packing round-trips every byte value and length', () => {
  const all = Uint8Array.from({ length: 512 }, (_, i) => (i * 37) & 0xff)
  for (let n = 0; n <= all.length; n++) {
    const packed = fw.pack7(all.subarray(0, n))
    assert.ok(packed.every((b) => b < 0x80))
    assert.deepEqual(fw.unpack7(packed), all.slice(0, n))
  }
})

test.skipIf(!have)('repacking the untouched image gives the identical file', () => {
  const again = fw.rebuild(original, fw.extract(original))
  assert.equal(fw.sha256(again), fw.ORIGINAL_SHA256)
  assert.deepEqual(again, original)
})

test.skipIf(!have)('the image ends exactly where the boot area starts', () => {
  assert.equal(fw.FLASH_BASE + fw.IMAGE_SIZE, fw.BOOT_AREA)
  assert.equal(fw.extract(original).length, fw.IMAGE_SIZE)
})

test.skipIf(!have)('one changed byte only touches its own packet', () => {
  const image = fw.extract(original)
  image[0x41c81] ^= 0x81
  const out = fw.rebuild(original, image)
  const p = fw.parse(original).packets[Math.floor(0x41c81 / fw.PACKET_SIZE)]
  const changed = [...out.keys()].filter((i) => out[i] !== original[i])
  assert.ok(changed.length >= 2 && changed.length <= 3)
  assert.ok(changed.every((i) => i >= p.dataAt && i <= p.checksumAt))
  assert.deepEqual(fw.extract(out), image)
})

test.skipIf(!have)('damaged files are refused', () => {
  const [first, second] = fw.parse(original).packets
  const broken = (at: number): Uint8Array => {
    const f = Uint8Array.from(original)
    f[at] ^= 1
    return f
  }
  const target = first.dataAt - 2 - 5 - 3 // inside the F7-terminated address message's tail
  for (const at of [first.dataAt, first.checksumAt, second.dataAt - 1])
    assert.throws(() => fw.parse(broken(at)))
  // every byte of the address/length message
  const start = original.findIndex(
    (_, i) => fw.IMAGE_SIZE && [0x7f, 0x7f, 1, 1, 3, 0x64].every((b, j) => original[i + j] === b)
  )
  assert.ok(start > 0 && start < target)
  for (let at = start + 2; at < start + 12; at++)
    assert.throws(() => fw.parse(broken(at)), /target address/)
  assert.throws(() => fw.parse(original.subarray(0, -1)))
  assert.throws(() => fw.rebuild(broken(first.dataAt), fw.extract(original)), /original/)
  assert.throws(() => fw.rebuild(original, new Uint8Array(fw.IMAGE_SIZE + 512)), /must be/)
})

test.skipIf(!have)('protected code cannot be changed', () => {
  for (const { start, end } of fw.PROTECTED)
    for (const at of [start, end - 1]) {
      const image = fw.extract(original)
      image[at - fw.RUN_BASE] ^= 1
      assert.throws(() => fw.rebuild(original, image), /changes the/)
    }
})

test.skipIf(!have)('files from elsewhere: only the firmware itself may differ from Kawai', () => {
  const image = fw.extract(original)
  image[0x41c81] ^= 1
  const file = fw.rebuild(original, image)
  assert.deepEqual(fw.verify(file), image)

  const slower = Uint8Array.from(file)
  slower[13] ^= 1 // ticks per beat
  assert.throws(() => fw.verify(slower), /isn't built like/)

  // A changed flash routine in an otherwise valid file.
  const at = fw.PROTECTED[0].start - fw.RUN_BASE
  const n = Math.floor(at / fw.PACKET_SIZE)
  const p = fw.parse(file).packets[n]
  const part = image.slice(n * fw.PACKET_SIZE, (n + 1) * fw.PACKET_SIZE)
  part[at % fw.PACKET_SIZE] ^= 1
  const packed = fw.pack7(part)
  file.set(packed, p.dataAt)
  file[p.checksumAt] = fw.checksum(packed)
  assert.throws(() => fw.verify(file), /flash erase/)
})

test.skipIf(!have)('reads what the version screen will show', () => {
  const image = fw.extract(original)
  const kawai = { lines: ['   KAWAI  MP8   ', '     V2.15      '], otherVersion: 'V1.15 W' }
  assert.deepEqual(fw.readDisplay(image), { ...kawai, sameAsKawai: true })
  // All our changes fit together and the file passes the checks.
  const own = fw.verify(fw.rebuild(original, fw.applyPatches(image, PATCHES)))
  assert.deepEqual(fw.readDisplay(own), {
    lines: ['   KAWAI  MP8   ', ' V2.15 Editor 6 '],
    otherVersion: 'V1.15 E6',
    sameAsKawai: false
  })
  image[0xfb7cc4 - fw.RUN_BASE] = 0 // other code there: don't guess
  assert.equal(fw.readDisplay(image), null)
})

test.skipIf(!have)('the user’s settings go into the firmware, and nothing else changes', () => {
  const at = SETTINGS - fw.FLASH_BASE
  const settings = Uint8Array.from({ length: SETTINGS_SIZE }, (_, i) => (i * 3) & 0x7f)
  const own = fw.rebuild(original, fw.applyPatches(fw.extract(original), PATCHES))
  for (const file of [original, own]) {
    const expected = fw.extract(file)
    expected.set(settings, at)
    const out = fw.withSettings(file, settings)!
    assert.deepEqual(fw.verify(out), expected)
    // Other settings in there already: leave them alone.
    assert.equal(fw.withSettings(out, settings), null)
  }
  assert.throws(() => fw.withSettings(own, settings.subarray(1)))
})
