import { mkdir, readdir, readFile, stat, writeFile } from 'fs/promises'
import { basename, join } from 'path'
import type { DumpSource, LibraryEntry } from '../shared/api'
import { getName, parseDump } from '../shared/mp8/sysex'

/** File name markers for dumps the app produced itself rather than received from the MP8. */
const APP_MARKERS = /_(WRITE|SNAPSHOT|Edited)[_.]/i

export function sourceOf(file: string): DumpSource {
  return APP_MARKERS.test(file) ? 'app' : 'mp8'
}

/**
 * Every dump the MP8 sends is written to disk immediately, before anything else happens, so a
 * capture can never be lost. Files are never overwritten.
 */
export class Library {
  /** Parsed descriptions keyed by file name + mtime, so listing doesn't re-parse 110 KB files. */
  private cache = new Map<string, LibraryEntry | null>()

  constructor(readonly dir: string) {}

  async init(): Promise<void> {
    await mkdir(this.dir, { recursive: true })
  }

  private resolve(file: string): string {
    const name = basename(file)
    if (name !== file || !name.toLowerCase().endsWith('.syx')) throw new Error('Invalid file name')
    return join(this.dir, name)
  }

  private async describe(file: string, bytes?: Uint8Array): Promise<LibraryEntry | null> {
    const path = join(this.dir, file)
    try {
      const s = await stat(path)
      const key = `${file}@${s.mtimeMs}`
      if (!bytes && this.cache.has(key)) return this.cache.get(key)!
      let entry: LibraryEntry | null = null
      try {
        const data = bytes ?? new Uint8Array(await readFile(path))
        const dump = parseDump(data)
        entry = {
          file,
          kind: dump.kind,
          source: sourceOf(file),
          size: data.length,
          mtime: s.mtimeMs,
          channel: dump.channel,
          name: dump.kind === 'current' ? getName(dump.records[0]) : undefined
        }
      } catch {
        entry = null
      }
      this.cache.set(key, entry)
      return entry
    } catch {
      return null
    }
  }

  async list(): Promise<LibraryEntry[]> {
    const files = (await readdir(this.dir)).filter((f) => f.toLowerCase().endsWith('.syx'))
    const entries = await Promise.all(files.map((f) => this.describe(f)))
    return entries.filter((e): e is LibraryEntry => e !== null).sort((a, b) => b.mtime - a.mtime)
  }

  async read(file: string): Promise<Uint8Array> {
    return new Uint8Array(await readFile(this.resolve(file)))
  }

  /** Writes a new file; never replaces an existing one. */
  async save(baseName: string, bytes: Uint8Array): Promise<LibraryEntry> {
    const safe = baseName.replace(/[^\w.+-]+/g, '_').slice(0, 80) || 'dump'
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    let file = `${stamp}_${safe}.syx`
    for (let i = 2; ; i++) {
      try {
        await writeFile(join(this.dir, file), bytes, { flag: 'wx' })
        break
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
        file = `${stamp}_${safe}_${i}.syx`
      }
    }
    const entry = await this.describe(file, bytes)
    if (!entry) throw new Error('Saved file is not a valid MP8 dump')
    return entry
  }

  pathOf(file: string): string {
    return this.resolve(file)
  }
}
