/**
 * Commands that agents run in the editor window (see shared/agent.ts). They use the same stores
 * as the UI, so the user sees every change and can undo it.
 */
import type { AgentReply, CommandInput, EditorCommand, SetupSource } from '@shared/agent'
import {
  RECORD_SIZE,
  diffOffsets,
  getName,
  setName as writeName,
  slotLabel
} from '@shared/mp8/sysex'
import {
  GLOBAL_SECTION,
  SECTIONS,
  fieldValue,
  formatValue,
  offsetLabel,
  read,
  sectionById
} from '@shared/mp8/layout'
import { applyBytes, applyField, parseHex, parseSlot, setupFromDump, toHex } from '@shared/mp8/edit'
import { soundLabel } from '@shared/mp8/sounds'
import { pedalRole } from '@shared/mp8/pedal'
import { chainOf } from '@shared/mp8/songs'
import { useSession } from './stores/session'
import { useSongs } from './stores/songs'
import { useUi } from './stores/ui'

type Handlers = {
  [N in EditorCommand | 'editor_state']: (
    input: N extends EditorCommand ? CommandInput<N> : unknown
  ) => unknown
}

export function useAgentCommands(): (command: string, input: unknown) => Promise<AgentReply> {
  const session = useSession()
  const songs = useSongs()
  const ui = useUi()

  const optionalSlot = (slot?: string | number): number | null =>
    slot === undefined ? null : parseSlot(slot)

  function requireStored(): Uint8Array[] {
    if (!session.stored || !session.songsReady)
      throw new Error(session.songsError ?? 'No Dump All is loaded in the editor yet')
    return session.stored
  }
  function requireIdle(): void {
    if (session.writing) throw new Error('Setups are being written to the MP8 right now')
  }

  async function resolveSource(src: SetupSource): Promise<{ record: Uint8Array; label: string }> {
    const slot = optionalSlot(src.slot)
    if (src.hex && src.file) throw new Error('Give either `file` or `hex`, not both')
    if (src.stored && (src.hex || src.file || slot === null))
      throw new Error('`stored` goes with `slot` only')
    let found: { record: Uint8Array; label: string }
    if (src.hex) {
      const data = parseHex(src.hex)
      found =
        data.length === RECORD_SIZE
          ? { record: data, label: getName(data) }
          : setupFromDump(data, slot)
    } else if (src.file) {
      let file = src.file
      if (file === 'latest') {
        const list = await window.mp8.library.list()
        const newest = list.find((e) => e.kind === 'current' && e.source === 'mp8')
        if (!newest) throw new Error('No Dump Current was received from the MP8 yet')
        file = newest.file
      }
      const hit = setupFromDump(await window.mp8.library.read(file), slot)
      found = { record: hit.record, label: `${hit.label} in ${file}` }
    } else if (slot !== null) {
      const stored = requireStored()
      const record = src.stored ? stored[slot] : session.recordAt(slot)
      found = { record, label: `${slotLabel(slot)} ${getName(record)}` }
    } else {
      if (!session.current) throw new Error('No setup is open in the editor')
      found = { record: session.current.record, label: session.workingName }
    }
    const record = found.record.slice()
    if (src.bytes) applyBytes(record, src.bytes)
    return { record, label: found.label }
  }

  const describe = (a: Uint8Array, b: Uint8Array): object[] =>
    diffOffsets(a, b).map((offset) => ({
      offset,
      what: offsetLabel(offset),
      from: a[offset],
      to: b[offset]
    }))

  function describeSongs(): object[] {
    return songs.list.map((song) => ({
      id: song.id,
      name: song.name,
      parts: song.steps.map((id) => session.songs.setups[id].name),
      slots: song.start === null ? [] : chainOf(song).map((_, i) => slotLabel(song.start! + i)),
      partNumbers: song.tag,
      extraPressProtection: song.guard,
      startsOver: !!song.loop,
      positionPicked: song.pinned
    }))
  }

  const state = (): object => ({
    ready: !!session.stored && session.songsReady,
    songsError: session.songsError ?? undefined,
    base: session.baseEntry && { file: session.baseEntry.file, what: session.baseLabel },
    open: session.current && {
      slot: session.current.slot === null ? null : slotLabel(session.current.slot),
      name: session.workingName,
      linkedSlots: session.linked?.slots.map(slotLabel),
      changes: session.changes.map(({ label, from, to }) => ({ label, from, to }))
    },
    pending: session.pending.map((d) => ({
      slot: slotLabel(d.slot!),
      name: getName(d.record),
      changedOnMp8: session.conflicted.includes(d) || undefined
    })),
    songs: describeSongs(),
    live: session.live,
    sendError: session.sendError ?? undefined,
    editBuffer: session.bufferState && {
      name: session.bufferState.name,
      inSync: session.bufferState.inSync
    },
    writing: session.writing,
    undo: session.undoStack.at(-1)?.label ?? null,
    redo: session.redoStack.at(-1)?.label ?? null
  })

  function songAction(p: CommandInput<'song_edit'>): void {
    requireStored()
    const need = <T>(value: T | undefined, what: string): T => {
      if (value === undefined) throw new Error(`${p.action} needs \`${what}\``)
      return value
    }
    if (p.action === 'create') {
      songs.create(optionalSlot(p.slot))
      if (p.name && !songs.error && songs.current) songs.rename(songs.current.id, p.name)
      return
    }
    const wanted = need(p.song, 'song')
    const hits = songs.list.filter((s) => s.id === wanted || s.name === wanted)
    if (hits.length !== 1) throw new Error(`${hits.length || 'No'} songs match "${wanted}"`)
    const song = hits[0]
    const part = (key: 'part' | 'toPart'): number => {
      const n = need(p[key], key)
      if (n > song.steps.length) throw new Error(`"${song.name}" has ${song.steps.length} parts`)
      return n - 1
    }
    switch (p.action) {
      case 'confirm_move':
        if (songs.pendingMove?.song !== song.id) throw new Error('No move is waiting')
        return songs.pendingMove.apply()
      case 'delete':
        return songs.remove(song.id)
      case 'rename':
        return songs.rename(song.id, need(p.name, 'name'))
      case 'add':
        return void songs.addSlot(song, parseSlot(need(p.slot, 'slot')))
      case 'remove_part':
        return void songs.removeStep(song, part('part'))
      case 'move_part':
        return void songs.moveStep(song, part('part'), part('toPart'))
      case 'make_variant':
        return void songs.makeVariant(song, part('part'))
      case 'part_numbers':
        return songs.setTag(song, need(p.on, 'on'))
      case 'extra_press_protection':
        return songs.setGuard(song, need(p.on, 'on'))
      case 'start_over':
        return void songs.setLoop(song, need(p.on, 'on'))
      case 'move_to': {
        const start = optionalSlot(p.slot)
        if (start !== null && !songFits(song.id, start))
          throw new Error(`"${song.name}" does not fit at ${slotLabel(start)}`)
        return songs.setStart(song, start)
      }
    }
  }
  /** Possible positions are worked out for the song on screen. */
  function songFits(id: string, start: number): boolean {
    ui.songId = id
    return songs.fits.some((f) => f.start === start)
  }

  const handlers: Handlers = {
    editor_state: state,

    setups_list({ query, limit }) {
      requireStored()
      const q = query?.toLowerCase()
      const pending = session.pendingSlots
      return session.slotNames
        .map((name, i) => ({
          slot: slotLabel(i),
          name,
          edited: pending.has(i) || undefined,
          song: session.songs.songs.find((s) => s.id === session.layout.get(i)?.song)?.name
        }))
        .filter((s) => !q || `${s.slot} ${s.name}`.toLowerCase().includes(q))
        .slice(0, limit)
    },

    async setup_get({ source, sections, details, hex }) {
      const { record, label } = await resolveSource(source)
      const wanted = sections?.map(sectionById) ?? [GLOBAL_SECTION, ...SECTIONS]
      const fields: Record<string, unknown> = {}
      for (const s of wanted)
        for (const f of s.fields) {
          if (f.key === 'pedalHigh') {
            const role = pedalRole(record)
            fields['global.pedalTarget'] =
              role === null ? 'system' : role === 'own' ? 'own' : slotLabel(role)
          }
          if (f.key === 'pedalHigh' || f.key === 'pedalLow') continue
          const raw = fieldValue(record, s, f)
          const text =
            f.format === 'sound'
              ? soundLabel(read(record, s, 'soundBank'), raw)
              : formatValue(f, raw)
          fields[`${s.id}.${f.key}`] = details
            ? {
                value: raw,
                text,
                label: f.label,
                min: f.min,
                max: f.max,
                options: f.options,
                special: f.special,
                hint: f.hint,
                offset: s.base + f.rel
              }
            : text === String(raw)
              ? raw
              : `${raw} (${text})`
        }
      return { setup: label, name: getName(record), fields, hex: hex ? toHex(record) : undefined }
    },

    async setup_compare(p) {
      const a = await resolveSource(p.a)
      const b = await resolveSource(p.b)
      const differences = describe(a.record, b.record)
      return { a: a.label, b: b.label, identical: !differences.length, differences }
    },

    setup_open({ slot }) {
      requireStored()
      session.openSlot(parseSlot(slot))
      return state()
    },

    async setup_edit(p) {
      requireStored()
      const from = p.copyFrom && (await resolveSource(p.copyFrom))
      requireIdle()
      const slot = optionalSlot(p.slot) ?? session.current?.slot ?? null
      const linked = slot === null ? undefined : session.layout.get(slot)
      if (linked?.song && p.fields && 'global.pedalTarget' in p.fields)
        throw new Error('This slot belongs to a song, which decides where the pedal goes')
      const labels: string[] = []
      if (from) labels.push(`copy of ${from.label}`)
      const mutate = (rec: Uint8Array): void => {
        if (from) rec.set(from.record)
        for (const [path, value] of Object.entries(p.fields ?? {}))
          labels.push(applyField(rec, path, value).label)
        if (p.bytes) {
          applyBytes(rec, p.bytes)
          labels.push(`bytes ${Object.keys(p.bytes).join(', ')}`)
        }
        if (p.name && !linked) {
          writeName(rec, p.name)
          labels.push(`name "${p.name}"`)
        }
      }
      // Try it on a copy first: the undo label needs the result, and errors must change nothing.
      mutate(slot === null ? session.current!.record.slice() : session.recordAt(slot).slice())
      const label = `Agent: ${labels.slice(0, 3).join('; ')}${labels.length > 3 ? ' …' : ''}`
      let changed = session.editSlot(slot, label, mutate)
      if (p.name && linked) {
        // Names of linked setups belong to the song and are a step of their own.
        session.openSlot(slot!)
        session.setName(p.name)
        changed = true
      }
      const record = slot === null ? session.current!.record : session.recordAt(slot)
      return {
        changed,
        slot: slot === null ? null : slotLabel(slot),
        name: getName(record),
        differsFromStored: slot === null ? undefined : describe(session.stored![slot], record)
      }
    },

    setup_revert(p) {
      requireStored()
      requireIdle()
      const slot = optionalSlot(p.slot) ?? session.current?.slot ?? null
      if (slot === null) throw new Error('The open setup is not stored in any slot')
      const main = session.canonical(slot)
      const ref = session.referenceOf(session.docs.get(`slot:${main}`) ?? null)
      const reverted =
        !!ref && session.editSlot(main, `Agent: revert ${slotLabel(main)}`, (rec) => rec.set(ref))
      return { reverted }
    },

    setup_merge({ from, to, conflicts, preview }) {
      requireStored()
      requireIdle()
      session.openSlot(parseSlot(from))
      const plan = to.map((t) => {
        const slot = parseSlot(t)
        if (session.canonical(slot) === session.current!.slot)
          throw new Error(`${slotLabel(slot)} is the source itself`)
        const found = session.previewMerge(slot)!.conflicts
        const choices = Object.fromEntries(found.map((c) => [c.offset, conflicts]))
        return { slot, choices, found, result: session.previewMerge(slot, choices)! }
      })
      const report = plan.map(({ slot, found, result }) => ({
        slot: slotLabel(slot),
        applied: [...new Set(result.applied.map(offsetLabel))],
        conflicts: found.map((c) => ({ what: offsetLabel(c.offset), ...c }))
      }))
      if (!preview) session.applyMerge(plan)
      return { applied: !preview, targets: report }
    },

    undo() {
      requireIdle()
      const undone = session.undoStack.at(-1)?.label ?? null
      session.undo()
      return { undone }
    },
    redo() {
      requireIdle()
      const redone = session.redoStack.at(-1)?.label ?? null
      session.redo()
      return { redone }
    },

    song_edit(p) {
      requireIdle()
      songAction(p)
      if (songs.error) throw new Error(songs.error)
      const move = songs.pendingMove
      return {
        pendingMove: move && {
          from: slotLabel(move.from),
          to: slotLabel(move.to),
          note: 'Not done yet: the song is already on the MP8 and would move. Use confirm_move.'
        },
        songs: describeSongs()
      }
    },

    async dump_load({ file }) {
      requireIdle()
      const entry = (await window.mp8.library.list()).find((e) => e.file === file)
      if (!entry) throw new Error(`No library file "${file}"`)
      if (entry.kind === 'sounds') throw new Error('Sound dumps cannot be opened in the editor')
      await session.loadEntry(entry)
      return state()
    },

    set_live({ on }) {
      session.live = on
      return { live: on }
    },

    async buffer_send({ source, name }) {
      const { record, label } = await resolveSource(source)
      if (name) writeName(record, name)
      await session.sendRecord(record)
      return { sent: getName(record), madeFrom: label, bytes: record.length }
    },

    async mp8_read({ what, slots }) {
      if (what !== 'slots') {
        requireIdle()
        const { file, name } = await window.mp8.midi.requestDump(what)
        return { file, name }
      }
      requireStored()
      const wanted = slots?.map(parseSlot) ?? session.pending.map((d) => d.slot!)
      if (!wanted.length) throw new Error('There are no unwritten edits: say which slots to read')
      const before = session.stored!
      const changed = new Set(await session.readSlots(wanted))
      return {
        slots: [...new Set(wanted)].map((s) => ({
          slot: slotLabel(s),
          name: getName(session.stored![s]),
          changedOnMp8: changed.has(s) ? describe(before[s], session.stored![s]) : undefined
        }))
      }
    },

    async mp8_write({ slots, overwritePanelChanges }) {
      requireStored()
      requireIdle()
      const pending = session.pending.map((d) => d.slot!)
      const chosen = new Set(slots?.map(parseSlot) ?? pending)
      const clean = [...chosen].filter((s) => !pending.includes(s))
      if (clean.length) throw new Error(`No unwritten edits in ${clean.map(slotLabel).join(', ')}`)
      // The slots of songs only make sense together.
      if ([...chosen].some((s) => session.layout.has(s)))
        for (const s of pending) if (session.layout.has(s)) chosen.add(s)
      if (!chosen.size) throw new Error('There are no unwritten edits')
      // Kawai's own firmware can't be asked; then this relies on the last known state.
      const checked = await session.readSlots([...chosen]).then(
        () => true,
        () => false
      )
      if (session.mp8Edits.length && !overwritePanelChanges)
        throw new Error(
          'A setup of a song was changed on the MP8 since editing began. Ask the user, then use overwritePanelChanges.'
        )
      const clash = session.conflicted.filter((d) => chosen.has(d.slot!))
      if (clash.length && !overwritePanelChanges)
        throw new Error(
          `Changed on the MP8 since editing began: ${clash.map((d) => slotLabel(d.slot!)).join(', ')}. Ask the user, then use overwritePanelChanges.`
        )
      const list = [...chosen].sort((a, b) => a - b)
      const single = await session.writeSlots(list)
      return {
        sent: single ? 'only these setups, each read back' : 'all 256 slots',
        written: list.map((s) => `${slotLabel(s)} ${getName(session.recordAt(s))}`),
        comparedWithMp8Before: checked,
        image: session.baseEntry?.file
      }
    }
  }

  return async (command, input) => {
    try {
      if (!Object.hasOwn(handlers, command)) throw new Error(`Unknown command "${command}"`)
      const run = handlers[command as keyof Handlers] as (input: unknown) => unknown
      // Plain JSON: reactive proxies can't leave the window.
      const result = JSON.parse(JSON.stringify((await run(input)) ?? null))
      return { ok: true, result }
    } catch (e) {
      const error = (e as Error).message.replace(
        /^Error invoking remote method '[^']+': (Error: )?/,
        ''
      )
      return { ok: false, error }
    }
  }
}
