/** Command line for agents and scripts: pnpm -s agent help */
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { COMMANDS, commandDef, parseCommand } from '../../src/shared/agent.ts'
import { START_HELP, run, start } from './client.mts'

const USAGE = `Controls the running MP8 editor. Prints JSON.

  pnpm -s agent <command> [key=value ...]
  pnpm -s agent <command> @input.json     (or - to read JSON from stdin)
  pnpm -s agent help <command>            input schema

Values are JSON where possible, otherwise text. key.sub=value sets one entry of an object:
  pnpm -s agent setup_edit slot=6-8-C fields.int1.volume=90
  pnpm -s agent buffer_send source.slot=6-8-C source.bytes='{"78":1}' name="AGENT TEST"
  pnpm -s agent midi_messages waitMs=60000 types='["dump"]'
`

function parseArgs(args: string[]): unknown {
  if (args.length === 1 && args[0] === '-') return JSON.parse(readFileSync(0, 'utf8'))
  if (args.length === 1 && args[0].startsWith('@'))
    return JSON.parse(readFileSync(args[0].slice(1), 'utf8'))
  const input: Record<string, unknown> = {}
  for (const arg of args) {
    const eq = arg.indexOf('=')
    if (eq < 1) throw new Error(`Expected key=value, got "${arg}"`)
    const [, key, sub] = /^([^.]+)(?:\.(.+))?$/.exec(arg.slice(0, eq))!
    const text = arg.slice(eq + 1)
    let value: unknown = text
    try {
      value = JSON.parse(text)
    } catch {
      /* plain text */
    }
    if (sub) input[key] = { ...(input[key] as object), [sub]: value }
    else input[key] = value
  }
  return input
}

function help(name?: string): string {
  if (!name) {
    const lines = Object.entries(COMMANDS).map(([n, d]) => `  ${n.padEnd(15)} ${d.description}`)
    return `${USAGE}\nCommands:\n  ${'editor_start'.padEnd(15)} ${START_HELP}\n${lines.join('\n')}`
  }
  const def = commandDef(name)
  if (!def) throw new Error(`Unknown command "${name}"`)
  return `${def.description}\n${JSON.stringify(z.toJSONSchema(def.input, { io: 'input' }), null, 2)}`
}

const [command, ...args] = process.argv.slice(2)
try {
  if (!command || command === 'help' || command === '--help') console.log(help(args[0]))
  else {
    const result =
      command === 'editor_start'
        ? await start()
        : await run(command, parseCommand(command, parseArgs(args)))
    console.log(JSON.stringify(result, null, 2))
  }
} catch (e) {
  console.error((e as Error).message)
  process.exitCode = 1
}
