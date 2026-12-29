/** Talks to the running editor over its named pipe. Shared by the CLI and the MCP server. */
import { spawn } from 'node:child_process'
import { request } from 'node:http'
import { fileURLToPath } from 'node:url'
import { pipePath, type AgentReply } from '../../src/shared/agent.ts'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const START_TIMEOUT_MS = 60_000

export class NotRunningError extends Error {}

export function run(command: string, input: unknown = {}): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath: pipePath(), method: 'POST' }, async (res) => {
      try {
        let body = ''
        for await (const chunk of res.setEncoding('utf8')) body += chunk
        const reply = JSON.parse(body) as AgentReply
        if (reply.ok) resolve(reply.result)
        else reject(new Error(reply.error))
      } catch (e) {
        reject(e)
      }
    })
    req.on('error', (e: NodeJS.ErrnoException) =>
      reject(
        e.code === 'ENOENT'
          ? new NotRunningError('The MP8 editor is not running. Start it with editor_start.')
          : e
      )
    )
    req.end(JSON.stringify({ command, input }))
  })
}

interface Status {
  editor: { ready: boolean }
}

/** Starts the editor (development build) unless it runs already, and waits until it is usable. */
export async function start(): Promise<unknown> {
  const status = (): Promise<Status | null> =>
    run('status').then(
      (s) => s as Status,
      (e) => {
        if (e instanceof NotRunningError) return null
        throw e
      }
    )
  let now = await status()
  if (!now) {
    // Detached, so the editor stays open when the agent's session ends.
    const child = spawn(
      process.execPath,
      ['node_modules/electron-vite/bin/electron-vite.js', 'dev', '--watch'],
      { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true }
    )
    child.unref()
  }
  const deadline = Date.now() + START_TIMEOUT_MS
  while (!now?.editor.ready && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 500))
    now = await status()
  }
  if (!now) throw new Error('The editor did not start. Run "pnpm dev" to see why.')
  return now
}

export const START_HELP = 'Start the editor if it is not running, and return its status.'
