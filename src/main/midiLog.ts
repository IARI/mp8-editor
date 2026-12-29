import { toHex } from '../shared/mp8/edit'
import { describeMessage } from '../shared/mp8/raw'

const KEEP = 2000
const HEX_BYTES = 64

export interface LogEntry {
  seq: number
  time: string
  direction: 'in' | 'out'
  type: 'dump' | 'sysex' | 'channel'
  text: string
  size: number
  /** The first bytes; complete dumps are in `file`. */
  hex: string
  file?: string
}

export interface LogQuery {
  after?: number
  types?: LogEntry['type'][]
  direction?: LogEntry['direction']
  limit: number
}

/** The last MIDI messages in both directions, so an agent can look back or wait for one. */
export class MidiLog {
  private entries: LogEntry[] = []
  private seq = 0
  private listeners = new Set<() => void>()

  add(
    direction: LogEntry['direction'],
    bytes: ArrayLike<number>,
    dump?: { text: string; file?: string }
  ): void {
    const cut = bytes.length > HEX_BYTES
    this.entries.push({
      seq: ++this.seq,
      time: new Date().toISOString(),
      direction,
      type: dump ? 'dump' : bytes[0] === 0xf0 ? 'sysex' : 'channel',
      text: dump?.text ?? describeMessage(bytes),
      size: bytes.length,
      hex: toHex(Array.from(bytes).slice(0, HEX_BYTES)) + (cut ? ' …' : ''),
      file: dump?.file
    })
    if (this.entries.length > KEEP) this.entries.shift()
    for (const l of [...this.listeners]) l()
  }

  private find({ after = 0, types, direction, limit }: LogQuery): LogEntry[] {
    return this.entries
      .filter(
        (e) =>
          e.seq > after &&
          (!types?.length || types.includes(e.type)) &&
          (!direction || e.direction === direction)
      )
      .slice(-limit)
  }

  /** Returns matching messages, waiting up to `waitMs` for the first one. */
  async query(
    query: LogQuery,
    waitMs = 0,
    signal?: AbortSignal
  ): Promise<{ messages: LogEntry[]; next: number }> {
    const q = { ...query, after: query.after ?? (waitMs ? this.seq : 0) }
    if (waitMs && !this.find(q).length)
      await new Promise<void>((resolve) => {
        const done = (): void => {
          clearTimeout(timer)
          this.listeners.delete(check)
          signal?.removeEventListener('abort', done)
          resolve()
        }
        const check = (): void => {
          if (this.find(q).length) done()
        }
        const timer = setTimeout(done, waitMs)
        this.listeners.add(check)
        signal?.addEventListener('abort', done)
      })
    return { messages: this.find(q), next: this.seq }
  }
}
