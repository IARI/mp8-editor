import { defineStore } from 'pinia'
import { computed, markRaw, ref, shallowRef, triggerRef, watch } from 'vue'
import { useDebounceFn, useThrottleFn } from '@vueuse/core'
import {
  NAME_LENGTH,
  NAME_OFFSET,
  RECORD_SIZE,
  buildAllDump,
  buildCurrentDump,
  diffOffsets,
  getName,
  parseDump,
  setName as writeName,
  slotLabel
} from '@shared/mp8/sysex'
import {
  GLOBAL_SECTION,
  ZONE_MODES,
  compositeOffsets,
  field as fieldOf,
  fieldAt,
  formatValue,
  zoneStateBytes,
  type FieldDef,
  type SectionDef
} from '@shared/mp8/layout'
import { writeLinkedField } from '@shared/mp8/edit'
import { sectionOf, writeMirrored, type Part } from '@shared/mp8/mirror'
import { mergeSetup, type ConflictChoice } from '@shared/mp8/merge'
import {
  checkSongsFile,
  emptySongs,
  layoutOf,
  mainSlot,
  planChange,
  slotsOf,
  type Placement,
  type SongMeta,
  type SongState,
  type SongsFile
} from '@shared/mp8/songs'
import { PEDAL_OFFSETS, forSlot, pedalRole, setPedalRole, type PedalRole } from '@shared/mp8/pedal'
import type { Arrangement } from '@shared/mp8/arrange'
import type { LibraryEntry } from '@shared/api'

/**
 * A document is one setup record being edited.
 * - Slot documents (`slot:<index>`) target a stored slot and are written by "Write to MP8".
 * - Capture documents (`capture:<file>`) hold a received Dump Current whose name matched no slot.
 */
export interface Doc {
  key: string
  slot: number | null
  record: Uint8Array
  /** The stored record when editing started; used to detect changes made on the MP8 meanwhile. */
  base: Uint8Array | null
  title: string
}

interface Patch {
  key: string
  offsets: number[]
  before: number[]
  after: number[]
}

export interface Command {
  id: number
  label: string
  patches: Patch[]
  time: number
  coalesce?: string
  /** Set when the step changed songs; undo and redo restore the whole song state. */
  songs?: { before: SongState; after: SongState }
  /** Set when setups changed places: old slot to new slot. The open setup stays open. */
  moved?: Map<number, number>
}

/** A linked setup that a received dump shows was changed and stored on the MP8 itself. */
export interface Mp8Edit {
  setup: string
  slot: number
  record: Uint8Array
}

const DRAFTS_KEY = 'mp8.drafts.v1'
const COALESCE_MS = 1200
const slotKey = (i: number): string => `slot:${i}`

export const useSession = defineStore('session', () => {
  /** The Dump All the stored setups come from (received, or the image the app last wrote). */
  const baseEntry = ref<LibraryEntry | null>(null)
  const baseLabel = ref<string>('')
  const stored = shallowRef<Uint8Array[] | null>(null)
  const docs = shallowRef(new Map<string, Doc>())
  const currentKey = ref<string | null>(null)
  /** The slot that was opened. For a linked setup, the document may stand for another copy. */
  const openedSlot = ref<number | null>(null)
  /** Bumped on every record mutation; computeds over typed arrays read it. */
  const rev = ref(0)
  const undoStack = ref<Command[]>([])
  const redoStack = ref<Command[]>([])
  let nextCommandId = 1

  /** Channel byte the MP8 uses in its dumps; echoed back when sending. */
  const deviceChannel = ref(0)

  const live = ref(true)
  const sendError = ref<string | null>(null)
  const lastSent = ref<number | null>(null)
  /** What the MP8's edit buffer holds, as far as the app knows. */
  const buffer = ref<{ key: string; rev: number; via: 'sent' | 'received' | 'chosen' } | null>(null)

  const writing = ref(false)

  /**
   * Songs tie several slots to one setup. Slot documents stay the drafts that get written; every
   * edit of a linked slot is applied to all slots of its setup, so they can't drift apart.
   */
  const songs = shallowRef<SongState>(emptySongs())
  const songMeta = shallowRef<SongMeta>({ bases: {}, written: {} })
  const songsReady = ref(false)
  const songsError = ref<string | null>(null)
  const mp8Edits = shallowRef<Mp8Edit[]>([])
  const layout = computed(() => layoutOf(songs.value))

  // ---------------------------------------------------------------- queries

  const storedNames = computed(() => stored.value?.map(getName) ?? [])
  const current = computed<Doc | null>(() => {
    void rev.value
    return currentKey.value ? (docs.value.get(currentKey.value) ?? null) : null
  })
  // Documents are mutated in place (new record array, same object), so read `rev` explicitly.
  const working = computed(() => {
    void rev.value
    return current.value?.record ?? null
  })

  function findSlotByName(name: string): number | null {
    const i = storedNames.value.findIndex((n) => n === name)
    return i >= 0 ? i : null
  }

  /** What a slot will hold after the next write: its draft, or the stored setup. */
  function recordAt(slot: number): Uint8Array {
    return docs.value.get(slotKey(slot))?.record ?? stored.value![slot]
  }
  const slotNames = computed(() => {
    void rev.value
    return stored.value?.map((_, i) => getName(recordAt(i))) ?? []
  })
  /** The setups there are to edit: linked copies count once, under their main slot. */
  const setupList = computed(() =>
    slotNames.value.flatMap((name, slot) => {
      const linked = layout.value.get(slot)
      if (!linked) return [{ slot, name }]
      return mainSlotOf(linked.setup) === slot
        ? [{ slot, name: songs.value.setups[linked.setup].name }]
        : []
    })
  )

  function mainSlotOf(setup: string): number | null {
    return mainSlot(songs.value, layout.value, setup)
  }
  /** Leads any copy of a linked setup to the one slot the editor shows. */
  function canonical(slot: number): number {
    const p = layout.value.get(slot)
    return p ? (mainSlotOf(p.setup) ?? slot) : slot
  }
  function placementOf(doc: Doc | null): Placement | null {
    return doc && doc.slot !== null ? (layout.value.get(doc.slot) ?? null) : null
  }
  /** The linked setup being edited, with all its slots. */
  const linked = computed(() => {
    const p = placementOf(current.value)
    return p ? { ...songs.value.setups[p.setup], slots: slotsOf(layout.value, p.setup) } : null
  })

  /** The record a document is compared against when showing what was edited. */
  function referenceOf(doc: Doc | null): Uint8Array | null {
    if (!doc || !stored.value) return null
    // The slot of a linked copy may still hold something unrelated, so compare with the setup.
    const link = placementOf(doc)
    const base = link && songMeta.value.bases[link.setup]
    if (base)
      return forSlot(
        Uint8Array.from(base),
        getName(doc.record),
        pedalRole(link.song ? doc.record : stored.value[doc.slot!])
      )
    if (doc.slot !== null) return stored.value[doc.slot]
    const match = findSlotByName(getName(doc.record))
    return match === null ? null : stored.value[match]
  }
  const reference = computed(() => {
    void rev.value
    return referenceOf(current.value)
  })
  const referenceIndex = computed(() => {
    const d = current.value
    if (!d) return null
    return d.slot ?? findSlotByName(getName(d.record))
  })

  function isDirty(doc: Doc): boolean {
    if (doc.slot === null) return true
    return !!stored.value && diffOffsets(stored.value[doc.slot], doc.record).length > 0
  }

  /** Slot documents that differ from the stored setup: what "Write to MP8" would change. */
  const pending = computed(() => {
    void rev.value
    void stored.value
    return [...docs.value.values()]
      .filter((d) => d.slot !== null && isDirty(d))
      .sort((a, b) => a.slot! - b.slot!)
  })
  const pendingSlots = computed(() => new Set(pending.value.map((d) => d.slot!)))
  /** Pending slots whose stored record changed since editing started (stored on the MP8 panel). */
  const conflicted = computed(() =>
    pending.value.filter(
      (d) => d.base && stored.value && diffOffsets(d.base, stored.value[d.slot!]).length > 0
    )
  )

  const changedOffsets = computed(() => {
    void rev.value
    const d = current.value
    const ref = reference.value
    return d && ref ? diffOffsets(ref, d.record) : []
  })

  const workingName = computed(() => {
    void rev.value
    return working.value ? getName(working.value) : ''
  })

  const bufferState = computed(() => {
    void rev.value
    const b = buffer.value
    if (!b) return null
    const doc = docs.value.get(b.key)
    if (!doc) return null
    return {
      name: getName(doc.record),
      key: b.key,
      inSync: b.rev === docRev(b.key),
      isCurrent: b.key === currentKey.value,
      /** It loaded what it has stored, not what the editor sent. */
      stored: b.via === 'chosen'
    }
  })

  // Per-document revision counters, to tell whether the MP8 buffer is in sync.
  const docRevs = new Map<string, number>()
  const docRev = (key: string): number => docRevs.get(key) ?? 0
  const bumpDoc = (key: string): void => {
    docRevs.set(key, docRev(key) + 1)
  }

  function touch(): void {
    rev.value++
    triggerRef(docs)
  }

  // ---------------------------------------------------------------- documents

  function ensureSlotDoc(index: number): Doc | null {
    const key = slotKey(index)
    let doc = docs.value.get(key)
    if (!doc) {
      if (!stored.value) return null
      doc = {
        key,
        slot: index,
        record: stored.value[index].slice(),
        base: stored.value[index].slice(),
        title: slotLabel(index)
      }
      docs.value.set(key, doc)
    }
    return doc
  }

  function openSlot(index: number): void {
    const slot = canonical(index)
    if (!ensureSlotDoc(slot)) return
    openedSlot.value = index
    currentKey.value = slotKey(slot)
    touch()
  }

  function openDoc(key: string): void {
    const doc = docs.value.get(key)
    if (doc && doc.slot !== null) openSlot(doc.slot)
    else if (doc) {
      currentKey.value = key
      touch()
    }
  }

  /** Drops documents that equal their stored setup, so the slot grid only marks real edits. */
  function pruneClean(): void {
    for (const [key, doc] of docs.value)
      if (key !== currentKey.value && doc.slot !== null && !isDirty(doc)) docs.value.delete(key)
  }

  // ---------------------------------------------------------------- history

  /**
   * Applies `mutate` to a copy of the document's record and records the difference as one undo
   * step. Steps with the same `coalesce` key within a short time merge (one drag = one step).
   */
  function edit(
    key: string,
    label: string,
    mutate: (record: Uint8Array) => void,
    coalesce?: string
  ): boolean {
    const doc = docs.value.get(key)
    if (!doc) return false
    const next = doc.record.slice()
    mutate(next)
    const patches = replaceRecord(doc, next)
    if (!patches.length) return false
    pushCommand(label, patches, coalesce)
    afterChange(key)
    return true
  }

  /**
   * Puts `next` into a document, and into every other copy when the slot belongs to a linked
   * setup. Copies keep their own names and pedal targets, which the songs control.
   */
  function replaceRecord(doc: Doc, next: Uint8Array): Patch[] {
    const link = placementOf(doc)
    if (!link) return patchDoc(doc, next)
    return slotsOf(layout.value, link.setup).flatMap((slot) => {
      const copy = ensureSlotDoc(slot)!
      const free = slot === doc.slot && !link.song
      return patchDoc(
        copy,
        forSlot(next, getName(copy.record), pedalRole(free ? next : copy.record))
      )
    })
  }

  function patchDoc(doc: Doc, next: Uint8Array): Patch[] {
    const offsets = diffOffsets(doc.record, next)
    if (!offsets.length) return []
    const patch: Patch = {
      key: doc.key,
      offsets,
      before: offsets.map((o) => doc.record[o]),
      after: offsets.map((o) => next[o])
    }
    doc.record = next
    bumpDoc(doc.key)
    return [patch]
  }

  function pushCommand(
    label: string,
    patches: Patch[],
    coalesce?: string,
    songChange?: Command['songs'],
    moved?: Command['moved']
  ): void {
    const top = undoStack.value[undoStack.value.length - 1]
    const now = Date.now()
    if (
      coalesce &&
      top?.coalesce === coalesce &&
      (trial !== null || now - top.time < COALESCE_MS) &&
      patches.length === top.patches.length &&
      patches.every((p, i) => p.key === top.patches[i].key)
    ) {
      // Merge: keep the oldest "before" for each offset, take the newest "after".
      patches.forEach((patch, n) => {
        const merged = top.patches[n]
        patch.offsets.forEach((o, i) => {
          const j = merged.offsets.indexOf(o)
          if (j >= 0) merged.after[j] = patch.after[i]
          else {
            merged.offsets.push(o)
            merged.before.push(patch.before[i])
            merged.after.push(patch.after[i])
          }
        })
      })
      top.time = now
      top.label = label
      undoStack.value = [...undoStack.value]
    } else {
      undoStack.value = [
        ...undoStack.value.slice(-499),
        {
          id: nextCommandId++,
          label,
          patches,
          time: now,
          coalesce,
          songs: songChange && markRaw(songChange),
          moved: moved && markRaw(moved)
        }
      ]
    }
    redoStack.value = []
  }

  function applyPatches(patches: Patch[], dir: 'before' | 'after'): string | null {
    let lastKey: string | null = null
    for (const p of dir === 'before' ? [...patches].reverse() : patches) {
      const doc = docs.value.get(p.key) ?? restoreDocForKey(p.key)
      if (!doc) continue
      const rec = doc.record.slice()
      p.offsets.forEach((o, i) => (rec[o] = p[dir][i]))
      doc.record = rec
      bumpDoc(p.key)
      lastKey = p.key
    }
    return lastKey
  }

  /** Re-creates a pruned slot document so an old undo step can still be applied. */
  function restoreDocForKey(key: string): Doc | null {
    const m = /^slot:(\d+)$/.exec(key)
    return m ? ensureSlotDoc(Number(m[1])) : null
  }

  /**
   * While the user tries values from a list, all of them become one undo step, however long it
   * takes. Holds what undo and redo were before.
   */
  let trial: { undo: Command[]; redo: Command[] } | null = null
  function beginTrial(): void {
    // The first try must not join an earlier step.
    const top = undoStack.value.at(-1)
    if (top) top.coalesce = undefined
    trial = { undo: undoStack.value, redo: redoStack.value }
  }
  /** Keeps the value tried last, or goes back to the one from before. */
  function endTrial(keep: boolean): void {
    if (!trial) return
    const { undo: undoBefore, redo: redoBefore } = trial
    trial = null
    const step = undoStack.value.at(-1)
    if (!step?.coalesce || undoStack.value.length === undoBefore.length) return
    step.coalesce = undefined
    const same = step.patches.every((p) => p.before.every((b, i) => b === p.after[i]))
    if (keep && !same) return
    if (!same) undo()
    undoStack.value = undoBefore
    redoStack.value = redoBefore
  }

  function undo(): void {
    const cmd = undoStack.value[undoStack.value.length - 1]
    if (!cmd) return
    undoStack.value = undoStack.value.slice(0, -1)
    redoStack.value = [...redoStack.value, cmd]
    stepTo(cmd, 'before')
  }

  function redo(): void {
    const cmd = redoStack.value[redoStack.value.length - 1]
    if (!cmd) return
    redoStack.value = redoStack.value.slice(0, -1)
    undoStack.value = [...undoStack.value, cmd]
    stepTo(cmd, 'after')
  }

  function stepTo(cmd: Command, dir: 'before' | 'after'): void {
    if (cmd.moved) {
      const back = new Map([...cmd.moved].map(([from, to]) => [to, from]))
      applyArranged(cmd, dir, dir === 'after' ? cmd.moved : back)
      return
    }
    const key = applyPatches(cmd.patches, dir)
    if (cmd.songs) {
      setSongs(cmd.songs[dir])
      return
    }
    if (!key) return
    const slot = docs.value.get(key)?.slot ?? null
    if (slot !== null) ensureSlotDoc(canonical(slot))
    currentKey.value = slot === null ? key : slotKey(canonical(slot))
    afterChange(currentKey.value)
  }

  function afterChange(key: string): void {
    touch()
    if (live.value && key === currentKey.value) sendThrottled()
  }

  // ---------------------------------------------------------------- edits on the current doc

  function fieldLabel(section: SectionDef, f: FieldDef): string {
    return section.id === 'global' ? f.label : `${section.label} · ${f.label}`
  }

  function setField(section: SectionDef, f: FieldDef, value: number): void {
    const key = currentKey.value
    if (!key) return
    edit(
      key,
      `${fieldLabel(section, f)} → ${formatValue(f, value)}`,
      (rec) => writeLinkedField(rec, section, f, value),
      `${key}:${section.id}:${f.key}`
    )
  }

  /** Sets a field of a zone's internal and MIDI-out part as one step; `value` is meant for `part`. */
  function setMirrored(z: number, part: Part, fieldKey: string, value: number): void {
    const key = currentKey.value
    if (!key) return
    const f = fieldOf(sectionOf(z, part), fieldKey)
    edit(
      key,
      `Zone ${z} · ${f.label} → ${formatValue(f, value)}`,
      (rec) => writeMirrored(rec, z, part, fieldKey, value),
      `${key}:zone${z}:${fieldKey}`
    )
  }

  /** Changes a zone's mode (0 Both, 1 Int, 2 MIDI) and/or on state, keeping the derived bytes. */
  function setZone(z: number, change: { mode?: number; on?: number }): void {
    const rec = working.value
    if (!rec) return
    const mode = change.mode ?? rec[fieldOf(GLOBAL_SECTION, `mode${z}`).rel]
    const on = change.on ?? rec[fieldOf(GLOBAL_SECTION, `zoneOn${z}`).rel]
    const what = change.mode !== undefined ? `mode → ${ZONE_MODES[mode]}` : on ? 'on' : 'off'
    setBytes(`Zone ${z} ${what}`, zoneStateBytes(z, mode, on))
  }

  /** Sets several bytes at once as one step (composite fields, key-range drags). */
  function setBytes(label: string, values: Record<number, number>, coalesce?: string): void {
    const key = currentKey.value
    if (!key) return
    edit(
      key,
      label,
      (rec) => {
        for (const [o, v] of Object.entries(values))
          rec[Number(o)] = Math.max(0, Math.min(127, Math.round(v)))
      },
      coalesce ? `${key}:${coalesce}` : undefined
    )
  }

  function setByte(offset: number, value: number): void {
    setBytes(`Byte #${offset} → ${value}`, { [offset]: value }, `byte:${offset}`)
  }

  function setName(name: string): void {
    const key = currentKey.value
    if (!key) return
    const link = linked.value
    if (link) {
      const plain = getName(forSlot(current.value!.record, name.trim(), null))
      if (!plain || plain === link.name) return
      const { setups } = songs.value
      commitSongs(`Name → "${plain}"`, {
        ...songs.value,
        setups: { ...setups, [link.id]: { ...setups[link.id], name: plain } }
      })
      return
    }
    edit(key, `Name → "${name.trim()}"`, (rec) => writeName(rec, name), `${key}:name`)
  }

  /** What the pedal does in a slot. Songs decide that for their own slots. */
  function setPedal(slot: number, role: PedalRole): void {
    if (layout.value.get(slot)?.song) return
    const doc = ensureSlotDoc(slot)
    if (!doc) return
    const does =
      role === null
        ? 'does what SYSTEM says'
        : role === 'own'
          ? 'never changes the setup'
          : `goes to ${slotLabel(role)}`
    edit(doc.key, `${slotLabel(slot)}: pedal ${does}`, (rec) => setPedalRole(rec, role))
  }

  /** Edits any slot (null: the open setup) as one undo step, without opening it. */
  function editSlot(
    slot: number | null,
    label: string,
    mutate: (rec: Uint8Array) => void
  ): boolean {
    const doc = slot === null ? current.value : ensureSlotDoc(canonical(slot))
    if (!doc) throw new Error('No setup to edit')
    const changed = edit(doc.key, label, mutate)
    pruneClean()
    return changed
  }

  /** Puts the given offsets (expanded to whole units) back to the stored values. */
  function revertOffsets(offsets: number[], label = 'Revert'): void {
    const key = currentKey.value
    const ref = reference.value
    if (!key || !ref) return
    const all = new Set<number>()
    for (const o of offsets) for (const u of compositeOffsets(o)) all.add(u)
    edit(key, label, (rec) => all.forEach((o) => (rec[o] = ref[o])))
  }

  function revertAll(): void {
    const key = currentKey.value
    const ref = reference.value
    if (!key || !ref) return
    edit(key, 'Revert all changes', (rec) => rec.set(ref))
  }

  // ---------------------------------------------------------------- songs

  /** Switches to another song state whose slot contents are already in place. */
  function setSongs(next: SongState): void {
    const doc = current.value
    const setup = placementOf(doc)?.setup
    songs.value = next
    if (doc && doc.slot !== null) {
      // Keep showing the same setup, even if its main slot moved.
      const slot = (setup && mainSlotOf(setup)) ?? canonical(doc.slot)
      ensureSlotDoc(slot as number)
      currentKey.value = slotKey(slot as number)
    }
    touch()
  }

  /**
   * Applies a new song state as one undo step: fills the slots the songs now use and restores the
   * ones they gave up. `contents` holds the data of new variants.
   */
  function commitSongs(
    label: string,
    next: SongState,
    contents: Record<string, Uint8Array> = {}
  ): void {
    if (!stored.value || !songsReady.value) return
    const before = songs.value
    const plan = planChange(before, next, recordAt, contents)
    const patches = [...plan.records].flatMap(([slot, record]) =>
      patchDoc(ensureSlotDoc(slot)!, record)
    )
    const bases = { ...songMeta.value.bases }
    for (const [slot, p] of layoutOf(plan.state)) {
      const home = plan.state.setups[p.setup].home
      bases[p.setup] ??= Array.from(home === null ? plan.records.get(slot)! : stored.value[home])
    }
    songMeta.value = { ...songMeta.value, bases }
    pushCommand(label, patches, undefined, { before, after: plan.state })
    setSongs(plan.state)
  }

  // ---------------------------------------------------------------- moving setups

  /**
   * Puts setups into other slots as one undo step (see shared/mp8/arrange.ts). They are the drafts
   * and stored setups as the editor shows them, so unwritten changes move along.
   */
  function arrange(label: string, change: Arrangement): boolean {
    if (!stored.value || !songsReady.value || writing.value || reading.value) return false
    const patches: Patch[] = []
    for (const [slot, record] of change.records) {
      const doc = ensureSlotDoc(slot)!
      const offsets = diffOffsets(doc.record, record)
      if (offsets.length)
        patches.push({
          key: doc.key,
          offsets,
          before: offsets.map((o) => doc.record[o]),
          after: offsets.map((o) => record[o])
        })
    }
    const before = songs.value
    if (!patches.length && change.state === before) return false
    const bases = { ...songMeta.value.bases }
    for (const [slot, p] of layoutOf(change.state))
      bases[p.setup] ??= Array.from(change.records.get(slot) ?? recordAt(slot))
    songMeta.value = { ...songMeta.value, bases }
    const songChange = change.state === before ? undefined : { before, after: change.state }
    pushCommand(label, patches, undefined, songChange, change.moved)
    applyArranged(undoStack.value.at(-1)!, 'after', change.moved)
    return true
  }

  /** The open setup stays open in its new slot, and so does what is known about the MP8's buffer. */
  function applyArranged(
    cmd: Command,
    dir: 'before' | 'after',
    moved: ReadonlyMap<number, number>
  ): void {
    const open = current.value
    const heard = open && soundOf(open)
    const inBuffer = buffer.value && docs.value.get(buffer.value.key)
    const synced = !!inBuffer && buffer.value!.rev === docRev(inBuffer.key)
    const bufferRecord = inBuffer?.record
    applyPatches(cmd.patches, dir)
    if (cmd.songs) songs.value = cmd.songs[dir]
    const follow = (slot: number): string => {
      const to = canonical(moved.get(slot) ?? slot)
      ensureSlotDoc(to)
      return slotKey(to)
    }
    if (inBuffer && inBuffer.slot !== null) {
      const key = follow(inBuffer.slot)
      const same = !diffOffsets(bufferRecord!, docs.value.get(key)!.record).length
      buffer.value = { ...buffer.value!, key, rev: synced && same ? docRev(key) : -1 }
    }
    if (open && open.slot !== null) {
      currentKey.value = follow(open.slot)
      if (openedSlot.value !== null)
        openedSlot.value = moved.get(openedSlot.value) ?? openedSlot.value
    }
    pruneClean()
    touch()
    const now = current.value
    if (live.value && heard && now && diffOffsets(heard, soundOf(now)).length) sendThrottled()
  }

  /** Loaded from songs.json, waiting for the stored setups to arrive. */
  let savedRecords: Record<string, number[]> | null = null
  let savedJson = ''

  async function loadSongs(): Promise<void> {
    try {
      const raw = await window.mp8.songs.load()
      if (raw) {
        const file = checkSongsFile(JSON.parse(raw))
        songs.value = file.state
        songMeta.value = file.meta
        savedRecords = file.records
        savedJson = raw
      }
      songsReady.value = true
    } catch (e) {
      // Leave the file alone: not being ready also blocks saving over it.
      songsError.value = (e as Error).message
    }
  }

  function linkedRecords(): Record<string, number[]> {
    const out: Record<string, number[]> = {}
    for (const id of Object.keys(songs.value.setups))
      out[id] = Array.from(recordAt(mainSlotOf(id)!))
    return out
  }

  const persistSongs = useDebounceFn(async () => {
    if (!songsReady.value || !stored.value || savedRecords) return
    const used = <T>(all: Record<string, T>, ids: string[]): Record<string, T> =>
      Object.fromEntries(ids.filter((id) => id in all).map((id) => [id, all[id]]))
    const file: SongsFile = {
      version: 1,
      state: songs.value,
      meta: {
        bases: used(songMeta.value.bases, Object.keys(songs.value.setups)),
        written: used(
          songMeta.value.written,
          songs.value.songs.map((s) => s.id)
        )
      },
      records: linkedRecords()
    }
    const json = JSON.stringify(file)
    if (json === savedJson || (!savedJson && !file.state.songs.length)) return
    try {
      await window.mp8.songs.save(json)
      savedJson = json
      songsError.value = null
    } catch (e) {
      songsError.value = `Songs could not be saved: ${(e as Error).message}`
    }
  }, 300)
  watch(rev, persistSongs)

  /**
   * After the stored setups were replaced: the PC's version of linked setups stays the truth, so
   * slots that hold anything else become pending again.
   */
  function reapplySongs(
    records: Record<string, number[]>,
    previous: Uint8Array[] | null,
    fromMp8: boolean
  ): void {
    const edits = new Map<string, Mp8Edit>()
    for (const [slot, p] of layout.value) {
      const now = stored.value![slot]
      const doc = ensureSlotDoc(slot)!
      const want = forSlot(
        Uint8Array.from(records[p.setup]),
        p.name,
        p.song ? (p.pedal ?? null) : pedalRole(doc.record)
      )
      doc.base = now.slice()
      if (diffOffsets(doc.record, want).length) {
        doc.record = want
        bumpDoc(doc.key)
      }
      const same = (a: Uint8Array, b: Uint8Array): boolean =>
        !diffOffsets(forSlot(a, '', null), forSlot(b, '', null)).length
      const base = songMeta.value.bases[p.setup]
      // Only a slot that did hold this setup before can have been edited on the MP8.
      if (
        fromMp8 &&
        previous &&
        base &&
        same(previous[slot], Uint8Array.from(base)) &&
        !same(now, previous[slot]) &&
        !same(now, want)
      )
        edits.set(p.setup, { setup: p.setup, slot, record: now.slice() })
    }
    mp8Edits.value = [...edits.values()]
  }

  function resolveMp8Edit(e: Mp8Edit, use: boolean): void {
    mp8Edits.value = mp8Edits.value.filter((x) => x !== e)
    const slot = use ? mainSlotOf(e.setup) : null
    if (slot === null || !songs.value.setups[e.setup]) return
    openSlot(slot)
    edit(slotKey(slot), `Take over "${songs.value.setups[e.setup].name}" from the MP8`, (rec) =>
      rec.set(e.record)
    )
  }

  // ---------------------------------------------------------------- loading

  async function loadBase(entry: LibraryEntry, record?: Uint8Array[]): Promise<void> {
    const records = record ?? parseDump(await window.mp8.library.read(entry.file)).records
    const previous = stored.value
    const linkedData = savedRecords ?? (previous ? linkedRecords() : {})
    savedRecords = null
    replaceStored(records, linkedData, entry.source === 'mp8')
    baseEntry.value = entry
    deviceChannel.value = entry.channel
    baseLabel.value =
      entry.source === 'app' ? 'image written by this app' : 'Dump All received from the MP8'
  }

  /** Takes over what the MP8 holds. Drafts stay; setups without edits follow the MP8. */
  function replaceStored(
    records: Uint8Array[],
    linkedData: Record<string, number[]>,
    fromMp8: boolean,
    keep: ReadonlySet<number> = new Set()
  ): void {
    const previous = stored.value
    if (previous)
      for (const doc of docs.value.values())
        if (doc.slot !== null && !keep.has(doc.slot) && !isDirty(doc)) {
          doc.record = records[doc.slot].slice()
          doc.base = records[doc.slot].slice()
          bumpDoc(doc.key)
        }
    stored.value = records
    reapplySongs(linkedData, previous, fromMp8)
    pruneClean()
    touch()
  }

  const reading = ref(false)

  /**
   * Reads single slots from the MP8 (needs the editor's own firmware) and updates what the editor
   * believes is stored there. Returns the slots that were different. With `keepMine`, those become
   * edits waiting to be written again: for checking slots right after writing them.
   */
  async function readSlots(slots: number[], keepMine = false): Promise<number[]> {
    if (!stored.value || !songsReady.value) throw new Error('No Dump All is loaded yet')
    if (writing.value) throw new Error('Setups are being written to the MP8 right now')
    if (reading.value) throw new Error('Setups are being read from the MP8 right now')
    reading.value = true
    try {
      const wanted = [...new Set(slots)]
      const records = await window.mp8.midi.readSetups(wanted)
      const image = [...stored.value]
      wanted.forEach((slot, i) => (image[slot] = records[i]))
      const changed = wanted.filter((s) => diffOffsets(image[s], stored.value![s]).length > 0)
      if (!changed.length) return []
      if (keepMine) for (const s of changed) ensureSlotDoc(s)!.base = image[s].slice()
      replaceStored(image, linkedRecords(), !keepMine, new Set(keepMine ? changed : []))
      baseLabel.value = 'stored setups, updated from the MP8'
      // The next start loads the newest full image, so it must hold this.
      const entry = await window.mp8.library.save(
        `READ_DumpAll_${changed.map(slotLabel).join('+')}`.slice(0, 60),
        buildAllDump(image, deviceChannel.value)
      )
      baseEntry.value = entry
      return changed
    } finally {
      reading.value = false
    }
  }

  /** A Dump Current: open it in the slot with the same name (undoable), or as a capture. */
  function receiveCurrent(entry: LibraryEntry, record: Uint8Array): void {
    deviceChannel.value = entry.channel
    const name = getName(record)
    const slot = findSlotByName(name)
    let key: string
    if (slot !== null) {
      const doc = ensureSlotDoc(canonical(slot))!
      key = doc.key
      edit(key, `Received "${name}" from the MP8`, (rec) => rec.set(record))
    } else {
      key = `capture:${entry.file}`
      docs.value.set(key, {
        key,
        slot: null,
        record: record.slice(),
        base: null,
        title: `Capture ${new Date(entry.mtime).toLocaleTimeString()}`
      })
    }
    currentKey.value = key
    buffer.value = { key, rev: docRev(key), via: 'received' }
    touch()
  }

  async function loadEntry(entry: LibraryEntry): Promise<void> {
    if (entry.kind === 'sounds') return
    const dump = parseDump(await window.mp8.library.read(entry.file))
    if (dump.kind === 'all') {
      await loadBase(entry, dump.records)
      if (!currentKey.value) openSlot(0)
    } else receiveCurrent(entry, dump.records[0])
  }

  /** Called for every dump the MP8 sends. */
  async function onReceived(entry: LibraryEntry, bytes: Uint8Array): Promise<void> {
    const dump = parseDump(bytes)
    if (dump.kind === 'sounds') return
    deviceChannel.value = dump.channel
    if (dump.kind === 'current') return receiveCurrent(entry, dump.records[0])
    await loadBase(entry, dump.records)
  }

  /** Assigns a capture (or any document) to a slot: its record becomes that slot's draft. */
  function assignToSlot(key: string, slot: number): void {
    const src = docs.value.get(key)
    const target = ensureSlotDoc(canonical(slot))
    if (!src || !target) return
    const record = src.record.slice()
    edit(target.key, `Put "${getName(record)}" into ${slotLabel(slot)}`, (rec) => rec.set(record))
    currentKey.value = target.key
    if (key.startsWith('capture:')) docs.value.delete(key)
    touch()
  }

  function discardDoc(key: string): void {
    const doc = docs.value.get(key)
    if (!doc) return
    if (doc.slot !== null && stored.value) {
      const ref = stored.value[doc.slot]
      edit(key, `Discard changes to ${doc.title}`, (rec) => rec.set(ref))
    } else docs.value.delete(key)
    if (currentKey.value === key && !docs.value.has(key)) currentKey.value = null
    touch()
  }

  // ---------------------------------------------------------------- MP8 edit buffer

  /**
   * What to send for a document. Copies of a linked setup differ in where the pedal goes, which the
   * MP8 looks up in its edit buffer, so the part of the song that was opened counts.
   */
  function soundOf(doc: Doc): Uint8Array {
    const slot = openedSlot.value
    return slot !== null && doc.slot !== null && canonical(slot) === doc.slot
      ? recordAt(slot)
      : doc.record
  }

  /** The MP8 loaded a stored slot. It plays the open setup, but without unwritten changes. */
  function noteLoaded(slot: number): void {
    const key = slotKey(canonical(slot))
    if (!docs.value.has(key)) return
    buffer.value = { key, rev: pendingSlots.value.has(slot) ? -1 : docRev(key), via: 'chosen' }
    touch()
  }

  async function sendNow(): Promise<void> {
    const doc = current.value
    if (!doc || writing.value) return
    const key = doc.key
    const at = docRev(key)
    try {
      const slot =
        openedSlot.value !== null && canonical(openedSlot.value) === doc.slot
          ? openedSlot.value
          : doc.slot
      await window.mp8.midi.sendCurrent(buildCurrentDump(soundOf(doc), deviceChannel.value), slot)
      lastSent.value = Date.now()
      sendError.value = null
      buffer.value = { key, rev: at, via: 'sent' }
      touch()
    } catch (e) {
      sendError.value = (e as Error).message.replace(/^Error invoking remote method '[^']+': /, '')
    }
  }
  /** Sends a record that is no document of the editor, e.g. a test dump made by an agent. */
  async function sendRecord(record: Uint8Array): Promise<void> {
    if (writing.value) throw new Error('Setups are being written to the MP8 right now')
    await window.mp8.midi.sendCurrent(buildCurrentDump(record, deviceChannel.value))
    buffer.value = null
  }

  // Throttle (leading + trailing) so changes are audible while dragging.
  const sendThrottled = useThrottleFn(sendNow, 150, true, true)

  // ---------------------------------------------------------------- write & merge

  /** Builds the full 256-slot image: stored setups with the chosen drafts applied. */
  function buildImage(slots: number[]): Uint8Array[] {
    if (!stored.value) throw new Error('No Dump All loaded')
    const image = stored.value.map((r) => r.slice())
    for (const s of slots) {
      const doc = docs.value.get(slotKey(s))
      if (doc) image[s] = doc.record.slice()
    }
    return image
  }

  /** Returns true if only these slots were sent (and read back), false if all 256 were. */
  async function writeSlots(slots: number[]): Promise<boolean> {
    if (!slots.length || writing.value) return false
    if (reading.value) throw new Error('Setups are being read from the MP8 right now')
    const image = buildImage(slots)
    const bytes = buildAllDump(image, deviceChannel.value)
    const label = slots
      .map((s) => `${slotLabel(s)}_${getName(image[s])}`)
      .join('+')
      .slice(0, 60)
    writing.value = true
    try {
      const result = await window.mp8.midi.writeAll(bytes, label, [...slots])
      // The MP8 now holds this image. The PC's copy is the truth, so there is nothing to confirm.
      const entries = await window.mp8.library.list()
      const entry = entries.find((e) => e.file === result.file) ?? null
      stored.value = image
      if (entry) baseEntry.value = entry
      baseLabel.value = 'image written by this app'
      for (const s of slots) {
        const doc = docs.value.get(slotKey(s))
        if (doc) doc.base = image[s].slice()
      }
      markSongsWritten(image)
      pruneClean()
      touch()
      return result.single
    } finally {
      writing.value = false
    }
  }

  /** Notes which linked setups and songs the written image contains completely. */
  function markSongsWritten(image: Uint8Array[]): void {
    const bases = { ...songMeta.value.bases }
    const written = { ...songMeta.value.written }
    const done = (slot: number): boolean => !diffOffsets(image[slot], recordAt(slot)).length
    for (const id of Object.keys(songs.value.setups))
      if (slotsOf(layout.value, id).every(done)) bases[id] = Array.from(image[mainSlotOf(id)!])
    for (const song of songs.value.songs)
      if ([...layout.value].every(([slot, p]) => p.song !== song.id || done(slot)))
        written[song.id] = song.start !== null
    songMeta.value = { bases, written }
  }

  function previewMerge(
    targetSlot: number,
    choices: Record<number, ConflictChoice> = {}
  ): ReturnType<typeof mergeSetup> | null {
    const src = current.value
    const base = reference.value
    if (!src || !base || !stored.value) return null
    const target = docs.value.get(slotKey(targetSlot))?.record ?? stored.value[targetSlot]
    return mergeSetup(base, src.record, target, choices, compositeOffsets)
  }

  /** Applies the current document's changes onto other slots' drafts (one undo step). */
  function applyMerge(targets: { slot: number; choices: Record<number, ConflictChoice> }[]): void {
    const src = current.value
    if (!src) return
    const patches: Patch[] = []
    for (const t of targets) {
      const result = previewMerge(t.slot, t.choices)
      const doc = ensureSlotDoc(t.slot)
      if (!result || !doc) continue
      patches.push(...replaceRecord(doc, result.record))
    }
    if (!patches.length) return
    pushCommand(
      `Apply changes of "${getName(src.record)}" to ${targets.map((t) => slotLabel(t.slot)).join(', ')}`,
      patches
    )
    touch()
  }

  // ---------------------------------------------------------------- persistence

  interface SavedDraft {
    key: string
    slot: number | null
    title: string
    record: number[]
    base: number[] | null
  }

  function restoreDrafts(): void {
    try {
      const saved = JSON.parse(localStorage.getItem(DRAFTS_KEY) ?? '[]') as SavedDraft[]
      for (const d of saved) {
        if (d.record.length !== RECORD_SIZE) continue
        docs.value.set(d.key, {
          key: d.key,
          slot: d.slot,
          title: d.title,
          record: Uint8Array.from(d.record),
          base: d.base ? Uint8Array.from(d.base) : null
        })
      }
      touch()
    } catch {
      /* corrupt drafts are ignored */
    }
  }

  const persist = useDebounceFn(() => {
    const out: SavedDraft[] = []
    for (const d of docs.value.values())
      if (d.slot === null || !stored.value || isDirty(d))
        out.push({
          key: d.key,
          slot: d.slot,
          title: d.title,
          record: Array.from(d.record),
          base: d.base ? Array.from(d.base) : null
        })
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(out))
  }, 400)
  watch(rev, persist)

  // ---------------------------------------------------------------- change descriptions

  /** Field-level description of the differences between the reference and the current doc. */
  const changes = computed(() => {
    void rev.value
    const d = current.value
    const ref = reference.value
    if (!d || !ref) return []
    const seen = new Set<number>()
    const out: { offsets: number[]; label: string; from: string; to: string; zone: number }[] = []
    let nameDone = false
    for (const o of changedOffsets.value) {
      if (seen.has(o)) continue
      if (o >= NAME_OFFSET && o < NAME_OFFSET + NAME_LENGTH) {
        if (nameDone) continue
        nameDone = true
        const offs = Array.from({ length: NAME_LENGTH }, (_, i) => NAME_OFFSET + i)
        offs.forEach((x) => seen.add(x))
        out.push({
          offsets: offs,
          label: 'Name',
          from: getName(ref),
          to: getName(d.record),
          zone: 0
        })
        continue
      }
      const unit = compositeOffsets(o)
      unit.forEach((x) => seen.add(x))
      const hit = fieldAt(o)
      if (hit) {
        const target = (r: Uint8Array): string => {
          const role = pedalRole(r)
          if (role === 'own') return 'Normal function'
          return role === null ? 'As in SYSTEM' : slotLabel(role)
        }
        const show = (r: Uint8Array): string =>
          unit[0] === PEDAL_OFFSETS[0] ? target(r) : unit.map((x) => r[x]).join(':')
        const head = fieldAt(unit[0])!
        out.push({
          offsets: unit,
          label:
            head.section.id === 'global'
              ? head.field.label
              : `${head.section.label} · ${head.field.label}`,
          from: show(ref),
          to: show(d.record),
          zone: hit.section.zone
        })
      } else
        out.push({
          offsets: [o],
          label: `Undecoded byte #${o}`,
          from: String(ref[o]),
          to: String(d.record[o]),
          zone: -1
        })
    }
    return out
  })

  return {
    setZone,
    // state
    baseEntry,
    baseLabel,
    stored,
    storedNames,
    slotNames,
    setupList,
    songs,
    songMeta,
    songsReady,
    songsError,
    layout,
    linked,
    mp8Edits,
    docs,
    currentKey,
    current,
    working,
    workingName,
    reference,
    referenceIndex,
    rev,
    undoStack,
    redoStack,
    deviceChannel,
    live,
    sendError,
    lastSent,
    bufferState,
    writing,
    reading,
    pending,
    pendingSlots,
    conflicted,
    changedOffsets,
    changes,
    // actions
    recordAt,
    canonical,
    commitSongs,
    loadSongs,
    resolveMp8Edit,
    findSlotByName,
    referenceOf,
    isDirty,
    openSlot,
    openedSlot,
    openDoc,
    arrange,
    noteLoaded,
    loadEntry,
    loadBase,
    onReceived,
    assignToSlot,
    discardDoc,
    undo,
    redo,
    beginTrial,
    endTrial,
    setField,
    setMirrored,
    setBytes,
    setByte,
    setName,
    editSlot,
    setPedal,
    readSlots,
    revertOffsets,
    revertAll,
    sendNow,
    sendRecord,
    buildImage,
    writeSlots,
    previewMerge,
    applyMerge,
    restoreDrafts
  }
})
