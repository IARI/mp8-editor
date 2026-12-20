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
  overwritten.
- Browses all 256 stored setups, with search.
- Keyboard map of all zone ranges, with on/off state.
- Edits volume, pan, reverb, chorus, bend range, cutoff, attack, key ranges, MIDI channel and
  program/bank, and shows the stored value next to each change.
- **Live mode:** each edit is sent to the MP8's edit buffer right away.
- Raw byte inspector for decoding the remaining parameters by ear.
- Three-way merge of setups (`src/shared/mp8/merge.ts`): apply the edits made to one setup onto a
  related setup while keeping that setup's own differences. There is no UI for this yet.

## What we know about the MP8's SysEx (firmware 1.30)

| Message      | Bytes                                         |
| ------------ | --------------------------------------------- |
| Dump Current | `F0 40 <ch> 20 00 0E` + 432 data bytes + `F7` |
| Dump All     | `F0 40 <ch> 21 00 0E` + 256 × 432 + `F7`      |

- Dumps can only be started from the panel (SYSTEM → Dump). No request message is known; the
  K-series style requests (`F0 40 0n 00/01 00 0E F7`) are ignored.
- A Dump Current sent to the MP8 replaces its edit buffer and re-loads it. A Dump All overwrites
  all 256 stored setups. The Windows USB-MIDI driver paces it at MIDI speed, so it takes about 35 s.
- Records are in slot order `1-1-A, 1-1-B, 1-1-C, 1-1-D, 1-2-A, …`. The setup name is 14 ASCII
  characters at record offset 2.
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

Only well-formed MP8 setup dumps are ever sent to the instrument; the main process enforces this.

## License

MIT
