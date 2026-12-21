/**
 * Utility process that owns the MIDI output port.
 *
 * On Windows, RtMidi's sendMessage blocks until a long SysEx has left the driver, which for a
 * Dump All is ~35 s at MIDI speed. Running it here keeps the main process (IPC, port polling,
 * incoming dumps, progress events) responsive.
 */
import { Output } from '@julusian/midi'
import type { WriterReply, WriterRequest } from './writerProtocol'

let output: Output | null = null
let openName: string | null = null

const port = process.parentPort
const reply = (m: WriterReply): void => port.postMessage(m)

function close(): void {
  try {
    output?.closePort()
    output?.destroy()
  } catch {
    /* port already gone */
  }
  output = null
  openName = null
}

port.on('message', ({ data }: { data: WriterRequest }) => {
  try {
    switch (data.type) {
      case 'open': {
        if (openName === data.name && output) return reply({ type: 'opened', name: data.name })
        close()
        const names = Output.getPortNames()
        const index = names.indexOf(data.name)
        if (index < 0) throw new Error(`MIDI output "${data.name}" not found`)
        const o = new Output()
        o.openPort(index)
        output = o
        openName = data.name
        return reply({ type: 'opened', name: data.name })
      }
      case 'close':
        close()
        return reply({ type: 'closed' })
      case 'send': {
        if (!output) throw new Error('MP8 output port is not open')
        const t0 = Date.now()
        output.sendMessage(Array.from(data.bytes))
        return reply({ type: 'sent', id: data.id, ms: Date.now() - t0 })
      }
    }
  } catch (e) {
    const message = (e as Error).message
    if (data.type === 'send') reply({ type: 'error', id: data.id, message })
    else reply({ type: 'error', message })
  }
})
