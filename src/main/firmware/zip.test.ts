import { crc32, deflateRawSync } from 'node:zlib'
import { expect, test } from 'vitest'
import { readFromZip } from './zip'

function zip(files: { name: string; data: Buffer; deflate: boolean }[]): Buffer {
  const parts: Buffer[] = []
  const directory: Buffer[] = []
  let offset = 0
  for (const { name, data, deflate } of files) {
    const packed = deflate ? deflateRawSync(data) : data
    const common = Buffer.alloc(26)
    common.writeUInt16LE(20, 0)
    common.writeUInt16LE(deflate ? 8 : 0, 4)
    common.writeUInt32LE(crc32(data), 10)
    common.writeUInt32LE(packed.length, 14)
    common.writeUInt32LE(data.length, 18)
    common.writeUInt16LE(name.length, 22)
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), common, Buffer.from(name), packed)
    const entry = Buffer.alloc(46)
    entry.write('PK\x01\x02', 'latin1')
    common.copy(entry, 6)
    entry.writeUInt32LE(offset, 42)
    directory.push(entry, Buffer.from(name))
    offset += 30 + name.length + packed.length
  }
  const end = Buffer.alloc(22)
  end.write('PK\x05\x06', 'latin1')
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, ...directory, end])
}

const manual = { name: 'Manual.pdf', data: Buffer.from('not this one'), deflate: true }
const data = Buffer.from('MThd update '.repeat(50))

test.each([true, false])('finds the update file in a ZIP (compressed: %s)', (deflate) => {
  const file = zip([manual, { name: 'dir/MP8.mid', data, deflate }])
  expect(readFromZip(file, /\.mid$/i, 1e6)).toEqual(data)
})

test('refuses files without it, other formats and oversized content', () => {
  expect(() => readFromZip(zip([manual]), /\.mid$/i, 1e6)).toThrow(/does not contain/)
  expect(() => readFromZip(Buffer.from('PK nonsense'), /\.mid$/i, 1e6)).toThrow(/Not a ZIP/)
  expect(() => readFromZip(zip([{ name: 'a.mid', data, deflate: true }]), /mid/, 10)).toThrow()
})
