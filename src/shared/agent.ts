/**
 * The agent interface: every command an agent can run in the editor. The main process validates
 * requests against these schemas; the MCP server and the CLI build their tools and help from them.
 *
 * Node runs this file directly (type stripping) for the CLI, so it must not import other sources.
 */
import { z } from 'zod'

/** The running editor listens here. Named pipes only accept requests from the same user. */
export const pipePath = (name = process.env['MP8_AGENT_PIPE'] || 'mp8-editor'): string =>
  `\\\\.\\pipe\\${name}`

export type AgentReply = { ok: true; result: unknown } | { ok: false; error: string }

const slot = z
  .union([z.string(), z.number()])
  .describe('Slot label as on the MP8 display ("6-8-C"), or index 0-255')
const bytes = z
  .record(z.string(), z.number())
  .describe('Raw bytes to set: { "<record offset 0-431>": <value 0-127> }')
const file = z.string().describe('File name from library_list')

const source = z
  .strictObject({
    slot: slot.optional(),
    stored: z
      .boolean()
      .optional()
      .describe('Use what the slot holds on the MP8, ignoring unwritten edits'),
    file: file
      .optional()
      .describe('Library file, or "latest" for the newest Dump Current received from the MP8'),
    hex: z.string().optional().describe('A 432-byte record or a complete dump, as hex'),
    bytes: bytes.optional()
  })
  .describe(
    'Which setup: `slot` (as edited in the app), `file` (plus `slot` if it is a Dump All) or ' +
      '`hex`. Empty means the setup that is open in the editor. `bytes` are changed in the copy.'
  )

interface Def {
  description: string
  input: z.ZodObject
  /** Only looks; changes neither the editor nor the MP8. */
  readOnly?: boolean
  /** Overwrites data stored on the instrument. */
  destructive?: boolean
  /** Runs in the main process (MIDI, files) instead of the editor window. */
  main?: boolean
}

export const COMMANDS = {
  status: {
    description:
      'MIDI connection, data folder and editor state: open setup, its changes, setups waiting to be written, live mode, undo step. Start here.',
    input: z.strictObject({}),
    readOnly: true,
    main: true
  },
  screenshot: {
    description: 'Screenshot of the editor window.',
    input: z.strictObject({}),
    readOnly: true,
    main: true
  },
  library_list: {
    description: 'Saved dumps, newest first. Everything the MP8 sends is saved automatically.',
    input: z.strictObject({
      kind: z.enum(['current', 'all', 'sounds']).optional(),
      source: z.enum(['mp8', 'app']).optional().describe('Received from the MP8, or app-written'),
      limit: z.number().int().min(1).max(500).default(20)
    }),
    readOnly: true,
    main: true
  },

  // ---------------------------------------------------------------- setups
  setups_list: {
    description: 'Slots and setup names, with unwritten edits marked.',
    input: z.strictObject({
      query: z.string().optional().describe('Part of the name or slot label'),
      limit: z.number().int().min(1).max(256).default(256)
    }),
    readOnly: true
  },
  setup_get: {
    description:
      'Decoded parameters of a setup as "<section>.<key>". Sections: global, int1-int4 (internal sound of a zone), ext1-ext4 (its MIDI out).',
    input: z.strictObject({
      source: source.default({}),
      sections: z.array(z.string()).optional().describe('Only these sections'),
      details: z.boolean().default(false).describe('Add label, range, options and byte offset'),
      hex: z.boolean().default(false).describe('Add the raw 432 bytes')
    }),
    readOnly: true
  },
  setup_compare: {
    description:
      'Byte differences between two setups, with parameter names. Good for checking that a dump came back as it was sent.',
    input: z.strictObject({ a: source, b: source }),
    readOnly: true
  },
  setup_open: {
    description:
      'Open a slot in the editor window. This alone does not send it to the MP8 (see buffer_send).',
    input: z.strictObject({ slot })
  },
  setup_edit: {
    description:
      'Edit a setup in the app as one undo step. Nothing is stored on the MP8 until mp8_write; in live mode, edits of the open setup are heard at once. Invalid values are rejected and then nothing changes.',
    input: z.strictObject({
      slot: slot.optional().describe('Default: the setup open in the editor'),
      copyFrom: source.optional().describe('First replace everything with this setup'),
      fields: z
        .record(z.string(), z.union([z.number(), z.string(), z.boolean()]))
        .optional()
        .describe(
          'By name from setup_get, raw or readable: { "int1.volume": 90, "ext1.keyLo": "C4", "global.mode2": "MIDI", "int1.sound": "<sound name>" }'
        ),
      bytes: bytes.optional(),
      name: z.string().min(1).max(14).optional()
    })
  },
  setup_revert: {
    description: 'Put a setup back to what is stored on the MP8 (undoable).',
    input: z.strictObject({ slot: slot.optional() })
  },
  setup_merge: {
    description:
      "Carry the changes made to one setup over to related ones, which keep their own differences. With preview, only reports what would change. Opens the 'from' setup.",
    input: z.strictObject({
      from: slot,
      to: z.array(slot).min(1),
      conflicts: z
        .enum(['target', 'source'])
        .default('target')
        .describe('Whose value wins where both setups changed the same parameter'),
      preview: z.boolean().default(true)
    })
  },
  undo: { description: 'Undo the last edit in the app.', input: z.strictObject({}) },
  redo: { description: 'Redo the last undone edit.', input: z.strictObject({}) },
  dump_load: {
    description:
      'Load a library file into the editor. A Dump All becomes the state the app believes the MP8 has, so only load an old one if the user asks.',
    input: z.strictObject({ file })
  },

  // ---------------------------------------------------------------- MP8
  set_live: {
    description: "Live mode: send each edit to the MP8's edit buffer right away.",
    input: z.strictObject({ on: z.boolean() })
  },
  buffer_send: {
    description:
      "Send one setup to the MP8's edit buffer (Dump Current). It sounds at once and shows its name, but is not stored: it is gone after a setup change or power-off, as are unsaved panel edits. Use `source.bytes` and `name` for test dumps; the editor's own data stays untouched.",
    input: z.strictObject({
      source: source.default({}),
      name: z.string().min(1).max(14).optional().describe('Name in the sent copy')
    })
  },
  mp8_write: {
    description:
      'Store edited setups on the MP8 permanently (sends all 256 slots, about 35 s; the image is saved to the library first). Only when the user asked for it.',
    input: z.strictObject({
      slots: z.array(slot).optional().describe('Default: every slot with unwritten edits'),
      overwritePanelChanges: z
        .boolean()
        .default(false)
        .describe('Also write slots that were changed on the MP8 itself since editing began')
    }),
    destructive: true
  },
  midi_select: {
    description: 'Choose the MIDI ports by name; null means find the MP8 automatically.',
    input: z.strictObject({ input: z.string().nullable(), output: z.string().nullable() }),
    main: true
  },
  midi_messages: {
    description:
      'MIDI log of both directions, and the way to wait for the MP8: with waitMs the call returns as soon as a matching message arrives. Pass the returned `next` as `after` to continue without gaps. The MP8 cannot be asked for a dump: the user has to press SYSTEM > Dump.',
    input: z.strictObject({
      after: z
        .number()
        .int()
        .optional()
        .describe('Only messages after this number. Default: with waitMs only new ones, else all'),
      waitMs: z.number().int().min(0).max(600_000).default(0),
      types: z.array(z.enum(['dump', 'sysex', 'channel'])).optional(),
      direction: z.enum(['in', 'out']).optional(),
      limit: z.number().int().min(1).max(500).default(50).describe('Newest n messages')
    }),
    readOnly: true,
    main: true
  },
  midi_send: {
    description:
      'Send short raw MIDI messages to the MP8: channel messages (notes, CC, program change), universal SysEx, and with `experimental` short Kawai SysEx for protocol research. Setup dumps go through buffer_send and mp8_write; firmware update messages are always refused.',
    input: z.strictObject({
      messages: z.array(z.string()).min(1).max(64).describe('One hex string each: "90 3C 64"'),
      gapMs: z.number().int().min(0).max(5000).default(0).describe('Pause between messages'),
      experimental: z
        .boolean()
        .default(false)
        .describe('Allow Kawai SysEx with unknown effect. Ask the user first')
    }),
    main: true
  }
} satisfies Record<string, Def>

export type CommandName = keyof typeof COMMANDS
export type CommandInput<N extends CommandName> = z.output<(typeof COMMANDS)[N]['input']>
export type EditorCommand = {
  [N in CommandName]: (typeof COMMANDS)[N] extends { main: true } ? never : N
}[CommandName]
export type SetupSource = z.output<typeof source>

export const commandDef = (name: string): Def | undefined =>
  Object.hasOwn(COMMANDS, name) ? COMMANDS[name as CommandName] : undefined

/** Checks a request; throws with a readable message when it doesn't fit. */
export function parseCommand(name: string, input: unknown): Record<string, unknown> {
  const def = commandDef(name)
  if (!def) throw new Error(`Unknown command "${name}"`)
  const result = def.input.safeParse(input ?? {})
  if (!result.success) throw new Error(`${name}: ${z.prettifyError(result.error)}`)
  return result.data
}
