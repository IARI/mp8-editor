/**
 * The agent interface: every command an agent can run in the editor. The main process validates
 * requests against these schemas; the MCP server and the CLI build their tools and help from them.
 *
 * Node runs this file directly (type stripping) for the CLI, so it may only import sources that
 * import nothing or name their imports with .ts.
 */
import { z } from 'zod'
import { BUTTONS } from './mp8/panel.ts'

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
      'MIDI connection, firmware (what can be installed, progress of a transfer), data folder and editor state: open setup, its changes, setups waiting to be written, songs, live mode, undo step. Start here.',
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

  mp8_system: {
    description:
      "The MP8's firmware version, restart and system settings (the SYSTEM menu). Apart from info, this needs the editor's own firmware V2.15 Editor 4 or later (`mp8.automatic`). Restarting takes some seconds and drops unsaved panel edits, so never do it while the user plays.",
    input: z.strictObject({
      action: z
        .enum(['info', 'restart', 'update_mode', 'restore_settings'])
        .describe(
          'info: what the MP8 is doing (running, waiting in the updater, or silent: Kawai or older firmware, or off); also saves its system settings, V2.15Y or later. restart: normal start, also out of an updater that update_mode started. update_mode: restart into the updater; changes nothing. restore_settings: store saved settings and restart'
        ),
      settingsFile: z.string().optional().describe('For restore_settings: a file listed by info')
    }),
    main: true
  },
  mp8_remote: {
    description:
      'Operate the MP8 as if standing at it. Returns what it plays (slot, name, mode, whether the pedal changes setups), its two display lines and its lamps. Good for testing pedal loops and for finding your way through its menus. Needs the editor\'s own firmware: "look" V2.15Y, buttons V2.15 Editor 6, the rest Editor 5 or later. Anything but look can drop unsaved panel edits and is heard at once, so never do it while the user plays.',
    input: z.strictObject({
      action: z
        .enum(['look', 'choose', 'pedal', 'pedal_hold', 'button'])
        .describe(
          'choose: go to a stored setup. pedal: press the foot switch (it does what the setup says, or else SYSTEM > Foot SW). pedal_hold: hold it for 1.3 s, which goes back one part if the pedal just changed the setup. button: press a button of the panel. STORE asks first and a second press stores permanently, and the SYSTEM menu changes settings: only when the user asked for that. Prefer mp8_write and choose where they do the job'
        ),
      slot: slot.optional().describe('For choose'),
      button: z
        .enum(Object.keys(BUTTONS) as [string, ...string[]])
        .optional()
        .describe(
          'For button. upper_n and lower_n are the two rows of select buttons: 6-8-A is upper_6, lower_8, a. menu_up / menu_down turn the pages of a menu'
        ),
      holdMs: z.number().int().min(50).max(5000).optional().describe('For button, default 120'),
      times: z.number().int().min(1).max(20).default(1).describe('For pedal, pedal_hold and button')
    }),
    main: true
  },
  firmware_flash: {
    description:
      'Replace the MP8\'s firmware (about 7 minutes; follow `firmware.job` in status). Give either `firmware` or `file`. Only when the user asked for it or agreed; they must leave the MP8 and the cable alone meanwhile. If the MP8 runs V2.15 Editor 4 or later (mp8_system info: `automatic`), everything is automatic: update mode, transfer, restart, check (`job.after`). Otherwise the user first has to switch it on with 6, 7 and 8 of the upper row held (the display shows "Flash_Programing / wait command"), and off and on again after "End of File". System settings are kept if they could be read before. Setups are not touched.',
    input: z.strictObject({
      firmware: z
        .enum(['editor', 'kawai'])
        .optional()
        .describe(
          "The editor's own firmware, or Kawai's original 2.15 (see status). After Kawai's, the next update needs the user again"
        ),
      file: z
        .string()
        .optional()
        .describe(
          'Absolute path of another firmware: an update file (.mid), or a raw 442368-byte image under development (see tools/firmware/cli.mts)'
        ),
      keepSettings: z
        .boolean()
        .default(true)
        .describe('Put the system settings that were saved last into the firmware'),
      unchecked: z
        .boolean()
        .default(false)
        .describe(
          "Don't wait for the MP8's answers. Only after a transfer failed with `job.unanswered`, and if the user agrees"
        ),
      displayShowsWaitCommand: z
        .literal(true)
        .optional()
        .describe('Needed for `unchecked`: the user has just confirmed it. Never assume it')
    }),
    destructive: true,
    main: true
  },

  // ---------------------------------------------------------------- setups
  setups_list: {
    description: 'Slots and setup names, with unwritten edits and song membership marked.',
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
          'By name from setup_get, raw or readable: { "int1.volume": 90, "ext1.keyLo": "C4", "global.mode2": "MIDI", "int1.sound": "<sound name>", "global.pedalTarget": "6-8-C" }. pedalTarget is what the foot switch does: a slot to go there, "own" to never change the setup (it sends global.footCc or acts as the SW button), "system" for what SYSTEM > Foot SW says (Setup+: the next slot). Before V2.15 Editor 7, "own" does not work and a slot only counts with Setup+'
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
  song_edit: {
    description:
      'Pedal songs: setups in playing order, stepped through with a foot switch. `status` lists songs with their ids and parts. Parts are numbered from 1.',
    input: z.strictObject({
      action: z
        .enum([
          'create',
          'delete',
          'rename',
          'add',
          'remove_part',
          'move_part',
          'make_variant',
          'part_numbers',
          'extra_press_protection',
          'start_over',
          'move_to',
          'confirm_move'
        ])
        .describe(
          'confirm_move carries out a move that an earlier action reported as `pendingMove`. start_over: the pedal goes from the last part to the first (MP8 Editor firmware V2.15Z)'
        ),
      song: z.string().optional().describe('Song id or name (not for create)'),
      slot: slot
        .optional()
        .describe('Setup for create / add; first slot for move_to (omit for automatic)'),
      part: z.number().int().min(1).optional(),
      toPart: z.number().int().min(1).optional(),
      name: z.string().optional(),
      on: z.boolean().optional()
    })
  },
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
  mp8_read: {
    description:
      "Read setups from the MP8. Needs the editor's own firmware (V2.15Y or later); with Kawai's, the user has to press SYSTEM > Dump.",
    input: z.strictObject({
      what: z
        .enum(['slots', 'current', 'all'])
        .default('slots')
        .describe(
          'slots: single stored setups, 0.2 s each; updates what the editor believes is stored, unwritten edits stay. current: the setup being played, opens in the editor. all: every setup, 45 s'
        ),
      slots: z.array(slot).max(256).optional().describe('Default: every slot with unwritten edits')
    })
  },
  mp8_write: {
    description:
      'Store edited setups on the MP8 permanently. A few are stored one by one and read back (V2.15 Editor 5 or later); otherwise all 256 slots are sent, about 35 s. The full image is saved to the library first. Only when the user asked for it.',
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
      'MIDI log of both directions, and the way to wait for the MP8: with waitMs the call returns as soon as a matching message arrives. Pass the returned `next` as `after` to continue without gaps. To get setups from the MP8, see mp8_read.',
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
      'Send short raw MIDI messages to the MP8: channel messages (notes, CC, program change), universal SysEx, and with `experimental` short Kawai SysEx for protocol research. Setup dumps go through buffer_send and mp8_write; firmware goes through firmware_flash.',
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
