/**
 * Sends one firmware file to the MP8, as a process of its own.
 *
 * It runs detached (Electron as plain Node), so closing, crashing or restarting the editor cannot
 * cut a transfer short. The editor follows it through the job file, also after a restart.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { Input, Output } from '@julusian/midi'
import type { FirmwareDisplay, FirmwareId, FirmwareJob } from '../../shared/api'
import { Answers } from './answers'
import { parse, sha256 } from './codec'
import { durationMs, FINISH, play, QUERY, realClock, TransferError } from './player'

export interface FlasherArgs {
  id: string
  firmware: FirmwareId
  label: string
  display: FirmwareDisplay | null
  file: string
  /** What the file must contain; checked again right before sending. */
  sha256: string
  output: string
  /** Where the MP8 answers. Null: send without checking. */
  input: string | null
  jobFile: string
  /** The MP8 is restarting into update mode: how long to wait for it. 0: it is there already. */
  waitMs: number
  settings: boolean
}

/** How often to start over after a failed transfer. The updater then simply erases again. */
const ATTEMPTS = 2

const args = JSON.parse(process.argv[2]) as FlasherArgs
const job: FirmwareJob = {
  id: args.id,
  firmware: args.firmware,
  label: args.label,
  display: args.display,
  pid: process.pid,
  phase: 'sending',
  sent: 0,
  checked: args.input !== null,
  resent: 0,
  total: 0,
  startedAt: Date.now(),
  updatedAt: Date.now(),
  durationMs: 0,
  automatic: args.waitMs > 0,
  settings: args.settings
}

function report(): void {
  job.updatedAt = Date.now()
  try {
    writeFileSync(args.jobFile, JSON.stringify(job))
  } catch {
    /* The editor may be reading it; the next report follows shortly. */
  }
}

function portIndex(names: string[], wanted: string, what: string): number {
  const ports = names.flatMap((name, i) => (name === wanted ? [i] : []))
  if (ports.length !== 1)
    throw new Error(`Found ${ports.length} MIDI ${what} named "${wanted}", need exactly one`)
  return ports[0]
}

interface Ports {
  input: Input | null
  output: Output
  close: () => void
}

function openPorts(answers: Answers): Ports {
  const input = args.input === null ? null : new Input()
  const output = new Output()
  const close = (): void => {
    input?.closePort()
    input?.destroy()
    output.closePort()
    output.destroy()
  }
  try {
    if (input) {
      input.ignoreTypes(false, true, true)
      input.on('message', (_dt, message) => answers.add(message))
      input.openPort(portIndex(Input.getPortNames(), args.input!, 'inputs'))
    }
    output.openPort(portIndex(Output.getPortNames(), args.output, 'outputs'))
  } catch (e) {
    close()
    throw e
  }
  return { input, output, close }
}

/** Opens the ports; if the MP8 is just restarting, tries until its updater answers. */
async function connect(answers: Answers): Promise<Ports> {
  if (!args.waitMs) return openPorts(answers)
  const end = Date.now() + args.waitMs
  while (Date.now() < end) {
    try {
      const ports = openPorts(answers)
      answers.clear()
      ports.output.sendMessage(Array.from(QUERY))
      if ((await answers.next(1_500)) === 'ok') return ports
      ports.close()
    } catch {
      /* The port is gone while the MP8 restarts. */
    }
    await realClock.sleep(500)
  }
  throw new TransferError('the MP8 did not go into update mode. Nothing was changed on it', true)
}

async function run(): Promise<void> {
  const bytes = new Uint8Array(readFileSync(args.file))
  if (sha256(bytes) !== args.sha256) throw new Error('The firmware file changed on disk')
  const update = parse(bytes)
  const answers = new Answers()
  const { input, output, close } = await connect(answers)
  job.total = update.messages.length
  job.durationMs = durationMs(update)
  job.startedAt = Date.now()
  report()
  try {
    for (let attempt = 1; ; attempt++) {
      try {
        await play(
          update,
          {
            send: (message) => {
              answers.clear()
              output.sendMessage(Array.from(message))
            },
            answer: input ? (timeoutMs) => answers.next(timeoutMs) : undefined
          },
          (sent, resent) => Object.assign(job, { sent, resent })
        )
        break
      } catch (e) {
        if (!input || attempt === ATTEMPTS || !(e instanceof TransferError) || e.unanswered) throw e
        // The MP8 has no complete firmware now, but its updater still runs.
        await realClock.sleep(3_000)
        Object.assign(job, { sent: 0, resent: 0, startedAt: Date.now() })
      }
    }
    // Every packet was confirmed; the last message only shows "End of File".
    await realClock.sleep(1_500)
    if (input) output.sendMessage(Array.from(FINISH))
    await realClock.sleep(300)
  } finally {
    close()
  }
}

async function finish(): Promise<void> {
  // The last report must arrive.
  for (let i = 0; i < 20; i++) {
    report()
    try {
      if (JSON.parse(readFileSync(args.jobFile, 'utf8')).phase === job.phase) return
    } catch {
      /* try again */
    }
    await new Promise((r) => setTimeout(r, 100))
  }
}

report()
const heartbeat = setInterval(report, 500)
run()
  .then(() => (job.phase = 'done'))
  .catch((e: Error) => {
    job.phase = 'error'
    job.error = e.message
    job.unanswered = e instanceof TransferError && e.unanswered
  })
  .finally(async () => {
    clearInterval(heartbeat)
    await finish()
    process.exit(job.phase === 'done' ? 0 : 1)
  })
