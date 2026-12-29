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
import { useSession } from './stores/session'

type Handlers = {
  [N in EditorCommand | 'editor_state']: (
    input: N extends EditorCommand ? CommandInput<N> : unknown
  ) => unknown
}

export function useAgentCommands(): (command: string, input: unknown) => Promise<AgentReply> {
  const session = useSession()

  const optionalSlot = (slot?: string | number): number | null =>
    slot === undefined ? null : parseSlot(slot)

  function requireStored(): Uint8Array[] {
    if (!session.stored) throw new Error('No Dump All is loaded in the editor yet')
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

  const state = (): object => ({
    ready: !!session.stored,
    base: session.baseEntry && { file: session.baseEntry.file, what: session.baseLabel },
    open: session.current && {
      slot: session.current.slot === null ? null : slotLabel(session.current.slot),
      name: session.workingName,
      changes: session.changes.map(({ label, from, to }) => ({ label, from, to }))
    },
    pending: session.pending.map((d) => ({
      slot: slotLabel(d.slot!),
      name: getName(d.record),
      changedOnMp8: session.conflicted.includes(d) || undefined
    })),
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

  const handlers: Handlers = {
    editor_state: state,

    setups_list({ query, limit }) {
      requireStored()
      const q = query?.toLowerCase()
      const pending = session.pendingSlots
      return session
        .stored!.map((_, i) => ({
          slot: slotLabel(i),
          name: getName(session.recordAt(i)),
          edited: pending.has(i) || undefined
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
        if (p.name) {
          writeName(rec, p.name)
          labels.push(`name "${p.name}"`)
        }
      }
      // Try it on a copy first: the undo label needs the result, and errors must change nothing.
      mutate(slot === null ? session.current!.record.slice() : session.recordAt(slot).slice())
      const label = `Agent: ${labels.slice(0, 3).join('; ')}${labels.length > 3 ? ' …' : ''}`
      const changed = session.editSlot(slot, label, mutate)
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
      const ref = session.referenceOf(session.docs.get(`slot:${slot}`) ?? null)
      const reverted =
        !!ref && session.editSlot(slot, `Agent: revert ${slotLabel(slot)}`, (rec) => rec.set(ref))
      return { reverted }
    },

    setup_merge({ from, to, conflicts, preview }) {
      requireStored()
      requireIdle()
      session.openSlot(parseSlot(from))
      const plan = to.map((t) => {
        const slot = parseSlot(t)
        if (slot === session.current!.slot)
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

    async mp8_write({ slots, overwritePanelChanges }) {
      requireStored()
      requireIdle()
      const pending = session.pending.map((d) => d.slot!)
      const chosen = new Set(slots?.map(parseSlot) ?? pending)
      const clean = [...chosen].filter((s) => !pending.includes(s))
      if (clean.length) throw new Error(`No unwritten edits in ${clean.map(slotLabel).join(', ')}`)
      if (!chosen.size) throw new Error('There are no unwritten edits')
      const clash = session.conflicted.filter((d) => chosen.has(d.slot!))
      if (clash.length && !overwritePanelChanges)
        throw new Error(
          `Changed on the MP8 since editing began: ${clash.map((d) => slotLabel(d.slot!)).join(', ')}. Ask the user, then use overwritePanelChanges.`
        )
      const list = [...chosen].sort((a, b) => a - b)
      await session.writeSlots(list)
      return {
        written: list.map((s) => `${slotLabel(s)} ${getName(session.recordAt(s))}`),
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
