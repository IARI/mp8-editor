import { EventEmitter } from 'events'
import { Input, Output } from '@julusian/midi'
import type { MidiStatus } from '../shared/api'

/** The MP8 enumerates with the generic USB-MIDI class name on Windows. */
const DEFAULT_PORT = /USB-MIDI|MP8|KAWAI/i

type Events = {
  status: [MidiStatus]
  sysex: [Uint8Array]
  activity: [number[]]
}

/**
 * Owns the MIDI ports. Polls the port list so the MP8 can be plugged in or switched on at any
 * time, and re-opens the chosen ports when they come back.
 */
export class MidiService extends EventEmitter<Events> {
  private input: Input | null = null
  private output: Output | null = null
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

  start(wantedInput: string | null, wantedOutput: string | null): void {
    this.wantedInput = wantedInput
    this.wantedOutput = wantedOutput
    this.poll()
    this.timer = setInterval(() => this.poll(), 2000)
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.closeAll()
  }

  getStatus(): MidiStatus {
    return this.status
  }

  select(input: string | null, output: string | null): MidiStatus {
    this.wantedInput = input
    this.wantedOutput = output
    this.closeAll()
    this.poll()
    return this.status
  }

  send(bytes: Uint8Array): void {
    if (!this.output) throw new Error('MP8 output port is not open')
    this.output.sendMessage(Array.from(bytes))
  }

  private pick(names: string[], wanted: string | null): string | null {
    if (wanted && names.includes(wanted)) return wanted
    if (wanted) return null
    return names.find((n) => DEFAULT_PORT.test(n)) ?? null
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
      if (this.status.output && this.status.output !== outName) this.closeOutput()
      if (inName && !this.input) this.openInput(inputs.indexOf(inName), inName)
      if (outName && !this.output) this.openOutput(outputs.indexOf(outName), outName)
    } catch (e) {
      error = `Could not open MIDI port: ${(e as Error).message}`
      this.closeAll()
    }

    const next: MidiStatus = {
      inputs,
      outputs,
      input: this.input ? inName : null,
      output: this.output ? outName : null,
      connected: !!this.input && !!this.output,
      error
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

  private openOutput(index: number, name: string): void {
    const output = new Output()
    output.openPort(index)
    this.output = output
    this.status = { ...this.status, output: name }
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

  private closeOutput(): void {
    try {
      this.output?.closePort()
      this.output?.destroy()
    } catch {
      /* port already gone */
    }
    this.output = null
  }

  private closeAll(): void {
    this.closeInput()
    this.closeOutput()
  }
}
