/** Reads the MP8's memory directly. Only the editor's own firmware answers (see requests.ts). */
import { EDIT_BUFFER, MIDI_CHANNEL, setupAddress } from '../shared/mp8/memory'
import {
  RECORD_SIZE,
  SETUP_COUNT,
  buildAllDump,
  buildCurrentDump,
  wireSeconds
} from '../shared/mp8/sysex'
import { readAnswer, readRequest } from './firmware/requests'

/** What this needs from the MidiService. */
export interface ReaderPort {
  isBusy(): boolean
  sendRaw(bytes: Uint8Array): Promise<number>
  on(event: 'sysex', listener: (m: Uint8Array) => void): unknown
  off(event: 'sysex', listener: (m: Uint8Array) => void): unknown
}

const TRIES = 3

export class MemoryReader {
  /** One request at a time: the MP8 keeps only one message. */
  private last: Promise<unknown> = Promise.resolve()
  private busy = 0

  constructor(
    private readonly midi: ReaderPort,
    private readonly slackMs = 500
  ) {}

  read(address: number, length: number): Promise<Uint8Array> {
    const job = this.last.then(() => this.readNow(address, length))
    this.last = job.catch(() => undefined)
    return job
  }

  /** Setups must not be written while they are being read, nor two at a time. */
  isBusy(): boolean {
    return this.busy > 0
  }

  async whileBusy<T>(what: () => Promise<T>): Promise<T> {
    this.busy++
    try {
      return await what()
    } finally {
      this.busy--
    }
  }

  /** The same bytes that the MP8 would send for a dump started on its panel. */
  async readDump(kind: 'current' | 'all'): Promise<Uint8Array> {
    const [channel] = await this.read(MIDI_CHANNEL, 1)
    return kind === 'all'
      ? buildAllDump(await this.readSetups([...Array(SETUP_COUNT).keys()]), channel)
      : buildCurrentDump(await this.read(EDIT_BUFFER, RECORD_SIZE), channel)
  }

  /** The records of these slots, in the same order. */
  readSetups(slots: number[]): Promise<Uint8Array[]> {
    return this.whileBusy(async () => {
      const out: Uint8Array[] = []
      for (const slot of slots) {
        const record = await this.read(setupAddress(slot), RECORD_SIZE)
        if (record.some((b) => b > 0x7f)) throw new Error('The MP8 sent something that is no setup')
        out.push(record)
      }
      return out
    })
  }

  private async readNow(address: number, length: number): Promise<Uint8Array> {
    const request = Uint8Array.from(readRequest(address, length))
    for (let i = 0; i < TRIES; i++) {
      const data = await this.ask(request, address, length)
      if (data) return data
    }
    throw new Error(
      'The MP8 does not answer. Reading single setups needs the MP8 Editor firmware, V2.15Y or later'
    )
  }

  private async ask(
    request: Uint8Array,
    address: number,
    length: number
  ): Promise<Uint8Array | null> {
    let timer: NodeJS.Timeout | undefined
    let listener = (_m: Uint8Array): void => undefined
    try {
      const answer = new Promise<Uint8Array>((resolve) => {
        listener = (m) => {
          const data = readAnswer(m, address, length)
          if (data) resolve(data)
        }
        this.midi.on('sysex', listener)
      })
      // Waits for its turn behind other messages, so the time only counts from here.
      await this.midi.sendRaw(request)
      const wait = wireSeconds((length * 8) / 7 + 20) * 1000 + this.slackMs
      const late = new Promise<null>((resolve) => (timer = setTimeout(resolve, wait, null)))
      return await Promise.race([answer, late])
    } finally {
      clearTimeout(timer)
      this.midi.off('sysex', listener)
    }
  }
}
