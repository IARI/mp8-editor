import { inflateRawSync } from 'node:zlib'

/** Reads the first file whose name matches from a ZIP. Throws if it is missing or damaged. */
export function readFromZip(zip: Buffer, name: RegExp, maxBytes: number): Buffer {
  // The end record sits behind everything else, with at most a 64 KB comment after it.
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]))
  if (end < 0) throw new Error('Not a ZIP file')
  let at = zip.readUInt32LE(end + 16)
  for (let i = zip.readUInt16LE(end + 10); i > 0; i--) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error('Damaged ZIP file')
    const nameLength = zip.readUInt16LE(at + 28)
    if (name.test(zip.toString('latin1', at + 46, at + 46 + nameLength))) {
      const local = zip.readUInt32LE(at + 42)
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
      const data = zip.subarray(start, start + zip.readUInt32LE(at + 20))
      return zip.readUInt16LE(at + 10) === 0
        ? data
        : inflateRawSync(data, { maxOutputLength: maxBytes })
    }
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
  }
  throw new Error('The ZIP does not contain the update file')
}
