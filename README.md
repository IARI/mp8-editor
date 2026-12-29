# MP8 Editor

A desktop setup editor and librarian for the **Kawai MP8** stage piano (2004–2006), built with
Electron, Vue 3, Vite, Pinia and Pinia Colada.

The MP8 has 256 setups (banks 1–8, setups 1–8, variations A–D), each with 4 zones that have an
internal sound part and an external MIDI part. Editing them on the panel is slow. This app reads
the setups over USB-MIDI, visualizes them and edits them live.

> Not affiliated with or endorsed by Kawai. Use at your own risk and keep backups.

## Features

- Auto-detects the MP8 (shown as `USB-MIDI` on Windows) and reconnects when it is switched on.
- Saves every dump the MP8 sends to `Documents/MP8 Editor/dumps` immediately. Files are never
  overwritten. The History list tells received dumps apart from files the app wrote.
- **Zone matrix:** every parameter as a row and every zone part (internal / MIDI out) as a column,
  with controls that suit each value: drag/type/arrow-key number cells, centred pan, bend stepper,
  note cells (`C4`, `f#5`), MIDI channel with clash warning, GM program search plus bank
  `MSB:LSB`, and internal sound picker. Changed values are highlighted against the stored setup.
- **Interactive keyboard map:** drag the ends or the middle of a zone range; internal and MIDI out
  move together while they match. With a note cell focused, click a key or play the MP8 to set it.
- **Drafts and undo:** every slot keeps its own edits (saved across restarts); Ctrl+Z / Ctrl+Y
  over all edits, including received dumps and merges.
- **Write to MP8:** stores the changed slots on the instrument (sent as one Dump All, about 35 s,
  with a progress bar). The image is saved before sending, and a following Dump All from the MP8
  is compared byte for byte.
- **Apply changes to other setups:** a three-way merge carries the edits made to one setup over to
  related ones (e.g. Afrika → Afrika Solo) while they keep their own differences.
- **Live mode:** each edit is sent to the MP8's edit buffer right away (throttled while dragging).
- Ctrl+P quick switcher, raw byte inspector and an "undecoded bytes" view for working out the rest.

## What we know about the MP8's SysEx

| Message              | Bytes                                         |
| -------------------- | --------------------------------------------- |
| Dump Current         | `F0 40 <ch> 20 00 0E` + 432 data bytes + `F7` |
| Dump All (Setup)     | `F0 40 <ch> 21 00 0E` + 256 × 432 + `F7`      |
| Dump All Sound (2.x) | `F0 40 <ch> 21 00 0E` + 256 × 52 + `F7`       |

- Dumps can only be started from the panel (SYSTEM → Dump). No request message is known; the
  K-series style requests (`F0 40 0n 00/01 00 0E F7`) are ignored.
- A Dump Current sent to the MP8 replaces its edit buffer and re-loads it. A Dump All overwrites
  all 256 stored setups. The Windows USB-MIDI driver paces it at MIDI speed, so it takes about 35 s.
- Records are in slot order `1-1-A, 1-1-B, 1-1-C, 1-1-D, 1-2-A, …`. The setup name is 14 ASCII
  characters at record offset 2.
- Setups store internal sounds as an ID (bank:number). Firmware 2.x shows a few IDs at different
  positions in the panel's sound list; the mapping is in
  [`src/shared/mp8/sounds.ts`](src/shared/mp8/sounds.ts). The setup format itself is unchanged
  between 1.30 and 2.15.
- The known parameter offsets are in [`src/shared/mp8/layout.ts`](src/shared/mp8/layout.ts).
  Fields marked _verified_ were checked against the MIDI messages the MP8 transmits.

## Development

```sh
pnpm install
pnpm dev        # run the app
pnpm test       # codec tests (the tests that need real dumps skip without captures/)
pnpm typecheck
pnpm build:win
```

The main process checks everything that goes to the instrument: well-formed MP8 setup dumps, and
for agents also short raw messages. Firmware updates and other bulk data are never sent.

## Control by agents (MCP and CLI)

An agent can use the running editor: read and edit setups, send test dumps, watch the MIDI
traffic, take screenshots. The app keeps the MIDI port, so nothing has to be closed, and
agent edits appear in the edit history, where they can be undone.

```sh
pnpm -s agent help                      # all commands; "help <command>" shows the input
pnpm -s agent editor_start              # starts the editor if needed
pnpm -s agent setup_edit slot=6-8-C fields.int1.volume=90
pnpm -s agent midi_messages waitMs=60000 types='["dump"]'   # wait for a dump from the MP8
```

The MCP server offers the same commands as tools. Command: `node`, argument: the absolute path of
[`tools/agent/mcp.mts`](tools/agent/mcp.mts) (Node 24, Windows).

- The commands are defined in [`src/shared/agent.ts`](src/shared/agent.ts). The app listens on the
  named pipe `\\.\pipe\mp8-editor`, which only accepts requests from the same Windows user.
- `buffer_send` only changes the setup being played. `mp8_write` stores setups permanently.
- For tests, `MP8_DATA_DIR=<dir>` and `MP8_AGENT_PIPE=<name>` run a second, separate instance.

## License

MIT
