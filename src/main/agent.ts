import { createServer, type IncomingMessage } from 'http'
import { join } from 'path'
import { writeFile } from 'fs/promises'
import { app, ipcMain, type BrowserWindow } from 'electron'
import {
  commandDef,
  parseCommand,
  pipePath,
  type AgentReply,
  type CommandInput
} from '../shared/agent'
import { parseHex } from '../shared/mp8/edit'
import { checkRawMessage } from '../shared/mp8/raw'
import type { Library } from './library'
import type { MidiLog } from './midiLog'
import type { MidiService } from './midi'

const MAX_BODY = 1_000_000

interface Deps {
  midi: MidiService
  log: MidiLog
  library: Library
  dataDir: string
  window: () => BrowserWindow | null
  selectPorts: (input: string | null, output: string | null) => Promise<unknown>
}

/**
 * Lets agents use the running editor (see shared/agent.ts), so nobody has to close it to free the
 * MIDI port. MIDI and file commands run here; the others go to the window, which owns the state.
 */
export function startAgentServer(deps: Deps): void {
  const { midi, log, library } = deps

  // ---------------------------------------------------------------- commands for the window

  let nextId = 1
  let windowReady = false
  const waiting = new Map<number, (reply: AgentReply) => void>()

  ipcMain.on('agent:ready', (e) => {
    windowReady = true
    const gone = (): void => {
      windowReady = false
      for (const answer of waiting.values())
        answer({ ok: false, error: 'The editor window was closed or reloaded meanwhile' })
      waiting.clear()
    }
    e.sender.once('did-start-loading', gone)
    e.sender.once('destroyed', gone)
    e.sender.once('render-process-gone', gone)
  })
  ipcMain.on('agent:reply', (_e, id: number, reply: AgentReply) => {
    waiting.get(id)?.(reply)
    waiting.delete(id)
  })

  async function askWindow(name: string, input: unknown): Promise<unknown> {
    const window = deps.window()
    if (!window || window.isDestroyed() || !windowReady)
      throw new Error('The editor window is not ready yet')
    const id = nextId++
    const reply = await new Promise<AgentReply>((resolve) => {
      waiting.set(id, resolve)
      window.webContents.send('agent:request', id, name, input)
    })
    if (!reply.ok) throw new Error(reply.error)
    return reply.result
  }

  // ---------------------------------------------------------------- commands handled here

  const handlers: Record<string, (input: never, signal: AbortSignal) => Promise<unknown>> = {
    async status() {
      return {
        pid: process.pid,
        dataDir: deps.dataDir,
        midi: { ...midi.getStatus(), busy: midi.isBusy() },
        editor: await askWindow('editor_state', {}).catch((e: Error) => ({
          ready: false,
          error: e.message
        }))
      }
    },
    async screenshot() {
      const image = await deps.window()?.webContents.capturePage()
      if (!image || image.isEmpty()) throw new Error('The editor window is closed or minimized')
      const file = join(app.getPath('temp'), `mp8-editor-${Date.now()}.png`)
      await writeFile(file, image.toPNG())
      return { file, ...image.getSize() }
    },
    async library_list({ kind, source, limit }: CommandInput<'library_list'>) {
      const all = await library.list()
      const hits = all.filter((e) => (!kind || e.kind === kind) && (!source || e.source === source))
      return {
        dir: library.dir,
        total: hits.length,
        files: hits.slice(0, limit).map(({ file, kind, source, name, mtime }) => ({
          file,
          kind,
          source,
          name,
          time: new Date(mtime).toISOString()
        }))
      }
    },
    midi_select: ({ input, output }: CommandInput<'midi_select'>) =>
      deps.selectPorts(input, output),
    midi_messages: ({ waitMs, ...query }: CommandInput<'midi_messages'>, signal) =>
      log.query(query, waitMs, signal),
    async midi_send({ messages, gapMs, experimental }: CommandInput<'midi_send'>, signal) {
      const parsed = messages.map(parseHex)
      for (const m of parsed) checkRawMessage(m, experimental)
      for (const [i, m] of parsed.entries()) {
        // Always finish: stopping halfway could leave notes hanging.
        if (i && gapMs && !signal.aborted) await new Promise((r) => setTimeout(r, gapMs))
        await midi.sendRaw(m)
      }
      return { sent: parsed.length }
    }
  }

  // ---------------------------------------------------------------- server

  async function readBody(req: IncomingMessage): Promise<string> {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of req as AsyncIterable<Buffer>) {
      size += chunk.length
      if (size > MAX_BODY) throw new Error('Request too large')
      chunks.push(chunk)
    }
    return Buffer.concat(chunks).toString('utf8')
  }

  const server = createServer(async (req, res) => {
    const abort = new AbortController()
    res.on('close', () => abort.abort())
    let reply: AgentReply
    try {
      const { command, input } = JSON.parse(await readBody(req))
      const checked = parseCommand(command, input)
      const run = commandDef(command)?.main ? handlers[command] : null
      const result = run
        ? await run(checked as never, abort.signal)
        : await askWindow(command, checked)
      reply = { ok: true, result }
    } catch (e) {
      reply = { ok: false, error: (e as Error).message }
    }
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify(reply))
  })
  // When the app restarts, the old instance can hold the pipe for another moment.
  server.on('error', (e: NodeJS.ErrnoException) => {
    if (e.code !== 'EADDRINUSE') return console.error('Agent interface failed', e)
    setTimeout(listen, 2000)
  })
  const listen = (): void => void server.listen(pipePath())
  listen()
}
