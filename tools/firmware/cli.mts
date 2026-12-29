/**
 * For working out new firmware changes; the editor builds and flashes the finished ones.
 *
 *   node tools/firmware/cli.mts unpack <update.mid> <image.bin>
 *   node tools/firmware/cli.mts repack <original.mid> <image.bin> <new.mid>
 *
 * Works on files only; it never talks to the MP8.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { extract, rebuild, sha256 } from '../../src/main/firmware/codec.ts'

const [command, ...paths] = process.argv.slice(2)
const save = (path: string, data: Uint8Array): void => {
  if (existsSync(path)) throw new Error(`${path} already exists`)
  writeFileSync(path, data)
  console.log(`${path}: ${data.length} bytes, sha256 ${sha256(data)}`)
}

if (command === 'unpack' && paths.length === 2) save(paths[1], extract(readFileSync(paths[0])))
else if (command === 'repack' && paths.length === 3)
  save(paths[2], rebuild(readFileSync(paths[0]), readFileSync(paths[1])))
else {
  console.error(
    'usage: unpack <update.mid> <image.bin> | repack <original.mid> <image.bin> <new.mid>'
  )
  process.exitCode = 1
}
