import { EventEmitter } from 'events'
import { join } from 'path'
import { utilityProcess, type UtilityProcess } from 'electron'
import { Input, Output } from '@julusian/midi'
import type { MidiStatus, SendProgress } from '../shared/api'
import { parseDump, wireSeconds, type DumpKind } from '../shared/mp8/sysex'
import type { WriterReply, WriterRequest } from './writerProtocol'

/** The MP8 enumerates with the generic USB-MIDI class name on Windows. */
const DEFAULT_PORT = /USB-MIDI|MP8|KAWAI/i
/** Transfers longer than this report progress. */
const PROGRESS_MIN_BYTES = 2000

type Events = {
  status: [MidiStatus]
  sysex: [Uint8Array]
  activity: [number[]]
  progress: [SendProgress]
  /** A message has left the port. */
  sent: [Uint8Array, string]
}

interface Job {
  id: number
  kind: DumpKind | 'raw'
  label: string
  bytes: Uint8Array
  resolve: (ms: number) => void
  reject: (e: Error) => void
}

/**
 * Owns the MIDI ports. Input lives in the main process; output lives in a utility process
 * (midiWriter) because sending a long SysEx blocks for as long as it takes on the wire.
 *
 * Sends are serialized. A queued Dump Current is replaced by a newer one, so live editing never
 * piles up, and nothing can interleave with a Dump All.
 */
export class MidiService extends EventEmitter<Events> {
  private input: Input | null = null
  private writer: UtilityProcess | null = null
  private writerOutput: string | null = null
  private openingOutput: string | null = null
  private wantedInput: string | null = null
  private wantedOutput: string | null = null
  private status: MidiStatus = {
    inputs: [],
    outputs: [],
    input: null,
    output: null,
    connected: false,
    error: null
  }
  private timer: NodeJS.Timeout | null = null
  private queue: Job[] = []
  private active: Job | null = null
  private nextId = 1
  private outputError: string | null = null
  /** Set while the firmware flasher owns the ports. */
  private held = false
  private onClosed: (() => void) | null = null

  start(wantedInput: string | null, wantedOutput: string | null): void {
    this.wantedInput = wantedInput
    this.wantedOutput = wantedOutput
    this.spawnWriter()
    this.poll()
    this.timer = setInterval(() => this.poll(), 2000)
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.closeInput()
    const w = this.writer
    this.writer = null
    w?.kill()
  }

  getStatus(): MidiStatus {
    return this.status
  }

  isBusy(): boolean {
    return this.held || !!this.active || this.queue.length > 0
  }

  /** Closes both ports and keeps them closed until release(), for the firmware flasher. */
  async hold(): Promise<void> {
    if (this.isBusy()) throw new Error('Another transfer is still running')
    this.held = true
    this.closeInput()
    if (!this.writer) return
    const closed = new Promise<void>((resolve) => (this.onClosed = resolve))
    this.post({ type: 'close' })
    await closed
  }

  release(): void {
    if (!this.held) return
    this.held = false
    if (this.timer) this.poll()
  }

  select(input: string | null, output: string | null): MidiStatus {
    this.wantedInput = input
    this.wantedOutput = output
    this.closeInput()
    this.post({ type: 'close' })
    this.writerOutput = null
    this.poll()
    return this.status
  }

  /** Opens the ports anew: after the MP8 has restarted, the old ones may be dead. */
  reopen(): void {
    if (this.timer && !this.isBusy()) this.select(this.wantedInput, this.wantedOutput)
  }

  /** Sends one MP8 dump, or a message with the same meaning. Resolves with the time the driver took. */
  send(bytes: Uint8Array, label: string, kind: DumpKind = parseDump(bytes).kind): Promise<number> {
    if (!this.writerOutput) return Promise.reject(new Error('MP8 output port is not open'))
    return new Promise((resolve, reject) => {
      if (kind === 'current') {
        const queued = this.queue.find((j) => j.kind === 'current')
        if (queued) {
          // Superseded: the newer state is what the MP8 should end up with.
          queued.bytes = bytes
          queued.label = label
          const prev = queued.resolve
          queued.resolve = (ms) => {
            prev(ms)
            resolve(ms)
          }
          const prevReject = queued.reject
          queued.reject = (e) => {
            prevReject(e)
            reject(e)
          }
          return
        }
      }
      this.queue.push({ id: this.nextId++, kind, label, bytes, resolve, reject })
      this.pump()
    })
  }

  /** Sends one short message; the caller has checked it (see checkRawMessage). */
  sendRaw(bytes: Uint8Array): Promise<number> {
    if (!this.writerOutput) return Promise.reject(new Error('MP8 output port is not open'))
    return new Promise((resolve, reject) => {
      this.queue.push({ id: this.nextId++, kind: 'raw', label: '', bytes, resolve, reject })
      this.pump()
    })
  }

  private pump(): void {
    if (this.active || !this.writer) return
    const job = this.queue.shift()
    if (!job) return
    this.active = job
    const { kind } = job
    const total = job.bytes.length
    const etaMs = wireSeconds(total) * 1000
    const startedAt = Date.now()
    const reported = total >= PROGRESS_MIN_BYTES
    const progress = (phase: SendProgress['phase'], error?: string): void => {
      if (!reported || kind === 'raw') return
      const elapsed = Date.now() - startedAt
      this.emit('progress', {
        id: job.id,
        kind,
        label: job.label,
        total,
        sent: phase === 'done' ? total : Math.min(total - 1, Math.round((elapsed / etaMs) * total)),
        startedAt,
        etaMs,
        phase,
        error
      })
    }
    progress('sending')
    const ticker = reported ? setInterval(() => progress('sending'), 200) : null
    const finish = (err: Error | null, ms = 0): void => {
      if (ticker) clearInterval(ticker)
      this.active = null
      this.activeFinish = null
      if (err) {
        progress('error', err.message)
        job.reject(err)
      } else {
        progress('done')
        this.emit('sent', job.bytes, job.label)
        job.resolve(ms)
      }
      this.pump()
    }
    this.activeFinish = finish
    this.post({ type: 'send', id: job.id, bytes: job.bytes })
  }

  private activeFinish: ((err: Error | null, ms?: number) => void) | null = null

  private spawnWriter(): void {
    const w = utilityProcess.fork(join(__dirname, 'midiWriter.js'), [], {
      serviceName: 'MP8 MIDI writer'
    })
    w.on('message', (m: WriterReply) => this.onWriter(m))
    w.on('exit', () => {
      if (this.writer !== w) return
      this.writer = null
      this.writerOutput = null
      this.openingOutput = null
      this.onClosed?.()
      this.onClosed = null
      this.activeFinish?.(new Error('MIDI writer stopped unexpectedly'))
      for (const j of this.queue.splice(0)) j.reject(new Error('MIDI writer stopped unexpectedly'))
      setTimeout(() => {
        if (this.timer) {
          this.spawnWriter()
          this.poll()
        }
      }, 1000)
    })
    this.writer = w
  }

  private post(m: WriterRequest): void {
    this.writer?.postMessage(m)
  }

  private onWriter(m: WriterReply): void {
    switch (m.type) {
      case 'opened':
        this.writerOutput = m.name
        this.openingOutput = null
        this.outputError = null
        this.publish()
        this.pump()
        break
      case 'closed':
        this.writerOutput = null
        this.openingOutput = null
        this.onClosed?.()
        this.onClosed = null
        this.publish()
        break
      case 'sent':
        if (this.active?.id === m.id) {
          const f = this.activeFinish
          this.activeFinish = null
          f?.(null, m.ms)
        }
        break
      case 'error':
        if (m.id !== undefined) {
          if (this.active?.id === m.id) {
            const f = this.activeFinish
            this.activeFinish = null
            f?.(new Error(m.message))
          }
          // The port probably vanished; reopen on the next poll.
          this.writerOutput = null
          this.post({ type: 'close' })
        } else {
          this.openingOutput = null
          this.outputError = m.message
        }
        this.publish()
        break
    }
  }

  private pick(names: string[], wanted: string | null): string | null {
    if (wanted && names.includes(wanted)) return wanted
    if (wanted) return null
    return names.find((n) => DEFAULT_PORT.test(n)) ?? null
  }

  private lastPorts: { inputs: string[]; outputs: string[]; error: string | null } = {
    inputs: [],
    outputs: [],
    error: null
  }

  private poll(): void {
    let error: string | null = null
    let inputs: string[] = []
    let outputs: string[] = []
    try {
      inputs = Input.getPortNames()
      outputs = Output.getPortNames()
    } catch (e) {
      error = `Could not list MIDI ports: ${(e as Error).message}`
    }
    const inName = this.pick(inputs, this.wantedInput)
    const outName = this.pick(outputs, this.wantedOutput)

    try {
      if (this.status.input && this.status.input !== inName) this.closeInput()
      if (inName && !this.input && !this.held) this.openInput(inputs.indexOf(inName), inName)
    } catch (e) {
      error = `Could not open MIDI input: ${(e as Error).message}`
      this.closeInput()
    }
    // Never touch the output port while a transfer is running.
    if (!this.active && !this.held) {
      if (this.writerOutput && this.writerOutput !== outName) {
        this.post({ type: 'close' })
        this.writerOutput = null
      }
      if (outName && !this.writerOutput && this.openingOutput !== outName && this.writer) {
        this.openingOutput = outName
        this.post({ type: 'open', name: outName })
      }
    }
    this.lastPorts = { inputs, outputs, error }
    this.publish()
  }

  private publish(): void {
    const { inputs, outputs, error } = this.lastPorts
    const next: MidiStatus = {
      inputs,
      outputs,
      input: this.input ? this.status.input : null,
      output: this.writerOutput,
      connected: !!this.input && !!this.writerOutput,
      error: error ?? (this.outputError ? `MIDI output: ${this.outputError}` : null)
    }
    if (JSON.stringify(next) !== JSON.stringify(this.status)) {
      this.status = next
      this.emit('status', next)
    }
  }

  private openInput(index: number, name: string): void {
    const input = new Input()
    // A Dump All is ~110 KB in one message; give RtMidi enough buffers so nothing is dropped.
    input.setBufferSize(8192, 32)
    input.ignoreTypes(false, true, true)
    input.on('message', (_dt, message) => {
      if (message[0] === 0xf0) this.emit('sysex', Uint8Array.from(message))
      else this.emit('activity', message)
    })
    input.openPort(index)
    this.input = input
    this.status = { ...this.status, input: name }
  }

  private closeInput(): void {
    try {
      this.input?.closePort()
      this.input?.destroy()
    } catch {
      /* port already gone */
    }
    this.input = null
  }
}
