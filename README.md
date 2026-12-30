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
- **Zone editor:** every parameter as a row and every zone as a column. INT and MIDI share one control
  while they match and split in place when they differ (≠ matches them); Alt+drag changes one side,
  the chain in the zone header separates them. Whatever is off stays out of sight without moving
  the rest, and folded groups sum up what they hold. The controls suit each value:
  drag/type/arrow-key number cells, centred pan, bend stepper, note cells (`C4`, `f#5`), MIDI channel
  with clash warning, and lists with search and categories for sounds, GM programs (plus bank
  `MSB:LSB`) and controllers. In a list, the arrow keys set each value right away, so with _Live_ you
  hear it on the MP8; Esc goes back. Changed values
  are highlighted against the stored setup.
- **Interactive keyboard map:** drag the ends or the middle of a zone range; a mirrored zone has
  one bar while INT and MIDI match. With a note cell focused, click a key or play the MP8 to set it.
- **Playable:** click the keys to play the MP8 with its current setup (lower on a key is louder,
  slide to glide).
- **Arranging setups:** drag a slot onto another to swap them, with Shift to duplicate it, with Ctrl
  to choose where its pedal goes. A label says what a drop will do. Pedals that led to a moved setup
  follow it. This also works with pedal songs: a setup dropped on a part takes its place, a copy on a
  part replaces only that part, and Ctrl from a part adds the target as the next one (from the last
  part to the first: start over). Dragged onto a spare factory template, a song moves as a whole. A
  slot marked 🔗 always holds the same setup as a part of a song and can be overwritten freely.
  Without dragging: arrow keys, then M, C or P on a slot, and Enter to drop.
- **Following each other:** the setup you open here also opens on the MP8, and the other way round
  (two arrows next to _Live_). Following the MP8 needs V2.15 Editor 6 or later. Opening a setup on
  the MP8 drops changes made on its panel that are not stored.
- **Drafts and undo:** every slot keeps its own edits (saved across restarts); Ctrl+Z / Ctrl+Y
  over all edits, including received dumps and merges.
- **Write to MP8:** stores the changed slots on the instrument. With the MP8 Editor firmware (V2.15
  Editor 5 or later) a few setups are stored one by one and read back; otherwise all 256 are sent as
  one Dump All (about 35 s, with a progress bar). The full image is saved before sending.
- **Read single setups** (_Read from MP8_): fetches only the slots of the open setup, 0.2 s each.
  Writing uses the same to look for changes made on the MP8 meanwhile, and to check the result.
  Needs the MP8 Editor firmware (V2.15Y or later); Kawai's firmware can't be asked for anything.
- **Pedal songs:** put setups into playing order and step through them with a foot switch (before
  V2.15 Editor 7, this needs SYSTEM → Foot SW → Setup+). Kawai's firmware can only step to the next
  slot, so the app stores repeated setups
  several times, finds consecutive slots (it only takes over factory MIDI templates that exist more
  than once) and keeps the copies linked: one edit changes them all. Songs are saved in
  `Documents/MP8 Editor/songs.json`.
- **Foot switch per setup:** with V2.15 Editor 7 or later ([`role.s`](tools/firmware/asm/role.s)),
  each setup decides: go to a certain setup, never change the setup (the pedal then sends its CC or
  acts as the SW button), or do what SYSTEM → Foot SW says. Before (V2.15Z or later), only a target
  counts, and only with Setup+.
- **Pedal loops:** the foot switch can go to any setup, e.g. back and forth between two. Songs can
  start over after their last part. From V2.15 Editor 5 on, a second press within 0.3 s is ignored, and
  holding the pedal for a second goes back one part (passing through the next one, as the MP8 only
  notices after a second that it is held). _Try on the MP8_ does the same from the editor.
- **Apply changes to other setups:** a three-way merge carries the edits made to one setup over to
  related ones (e.g. Afrika → Afrika Solo) while they keep their own differences.
- **Live mode:** each edit is sent to the MP8's edit buffer right away (throttled while dragging), so
  you hear it without storing it. From V2.15 Editor 6 on ([`play.s`](tools/firmware/asm/play.s)), the
  MP8 stays in the setup's slot meanwhile, and the pedal leads to unwritten versions, too. Older
  firmware goes to SOUND mode, and the pedal only leads to stored setups.
- **MP8 firmware** (click the connection status, then _MP8 firmware…_): installs the editor's own
  firmware, Kawai's original 2.15 or a firmware file of your choice. From V2.15 Editor 4 on, updates run by
  themselves, including update mode, restart and check; before that, the editor guides through them.
  The system settings are saved and kept. See [Custom firmware](#custom-firmware).
- Ctrl+S opens the write dialog (Enter confirms), Ctrl+Shift+S writes right away. It still asks if a
  slot was changed on the MP8 meanwhile.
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
for agents also short raw messages. Firmware only goes out through the firmware service, never as a
raw message.

## Custom firmware

Unofficial, at your own risk. The editor downloads Kawai's MP8 2.15 update from Kawai (it is
copyrighted, so never commit it or a modified copy), checks its hash, and changes only the bytes
listed in [`patches.ts`](src/main/firmware/patches.ts). The result is the "MP8 Editor firmware".

- **Adding a change:** add an entry to `PATCHES` with the release number as `since`, and change the version text so the display tells the
  releases apart. The build stops if the original bytes don't match.
- **Other firmware files:** accepted if everything around the firmware itself (addresses, order,
  timing) is identical to Kawai's file. `tools/firmware/cli.mts repack` makes such files.
- **Version screen:** the dialog reads what the MP8 will show (switched on with STORE held) from
  the firmware itself, by following the code that draws that screen.
- **What can't be changed:** the address and length in Kawai's file, the flash erase/write routines
  and the start-up marker ([`codec.ts`](src/main/firmware/codec.ts) enforces this). The update does
  not cover the MP8's boot area, which holds the updater.
- **Sending** takes 400 s at Kawai's recommended pace and runs as its own process
  ([`flasher.ts`](src/main/firmware/flasher.ts)), so closing or restarting the editor doesn't cut it
  short. No other MIDI goes out meanwhile. The sender first asks whether the MP8 is there (Kawai's own start
  message gets no answer). The MP8 then confirms the erase and every packet: damaged packets are sent
  again, and anything else that goes wrong stops the transfer.
- **By itself:** V2.15 Editor 4 and later restart on request, also into update mode
  ([`restart.s`](tools/firmware/asm/restart.s)). The updater in flash stays Kawai's: only its copy in
  RAM learns to restart the MP8 at the end. Holding 6, 7 and 8 of the upper row while switching on
  works with any firmware, even a broken one, because the MP8 checks it before the main program.
- **System settings** lie in the area that an update overwrites. The editor reads them (V2.15Y or
  later), keeps them in `Documents/MP8 Editor/firmware/settings-*.bin`, and puts them into the
  firmware it sends. It can also store them on their own
  ([`settings.s`](tools/firmware/asm/settings.s)).
- **Next setup on the display:** where the pedal changes setups, the second line of the main page shows where
  the pedal goes next, e.g. `>2 Afrika Solo` ([`display.s`](tools/firmware/asm/display.s), from
  V2.15 Editor 6 on).
- **Reports:** the MP8 can tell when it goes to another setup
  ([`report.s`](tools/firmware/asm/report.s), from V2.15 Editor 6 on). It only does so once the editor
  asks for it.
- **Foot switch, storing and remote control:** [`pedal.s`](tools/firmware/asm/pedal.s),
  [`store.s`](tools/firmware/asm/store.s) (does what the STORE button does) and
  [`remote.s`](tools/firmware/asm/remote.s) explain what the editor's firmware adds there.
- **Going back:** send _Kawai 2.15 (original)_.
- `tools/firmware/cli.mts` unpacks and repacks images for working out new changes. The firmware
  tests need `tools/firmware/images/MP8_PG215.mid` and skip without it.

## Control by agents (MCP and CLI)

An agent can use the running editor: read and edit setups, build pedal songs, send test dumps, watch
the MIDI traffic, take screenshots. The app keeps the MIDI port, so nothing has to be closed, and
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
- `firmware_flash` replaces the MP8's firmware: by itself if the MP8 runs V2.15 Editor 4 or later, else the
  user has to put it into update mode first. `mp8_system` tells which, restarts the MP8, and saves
  and restores its system settings. `mp8_remote` chooses setups on it, presses its buttons and the
  foot switch, and tells what it plays and what its display and lamps show.
- For tests, `MP8_DATA_DIR=<dir>` and `MP8_AGENT_PIPE=<name>` run a second, separate instance.

## License

MIT
