import { defineStore } from 'pinia'
import { computed, ref, shallowRef, triggerRef, watch } from 'vue'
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
import { mergeSetup, type ConflictChoice } from '@shared/mp8/merge'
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
}

export interface VerifyResult {
  ok: boolean
  differing: number[]
  time: number
}

const DRAFTS_KEY = 'mp8.drafts.v1'
const COALESCE_MS = 1200
const slotKey = (i: number): string => `slot:${i}`

export const useSession = defineStore('session', () => {
  /** The Dump All the stored setups come from (received, or the image the app last wrote). */
  const baseEntry = ref<LibraryEntry | null>(null)
  const baseLabel = ref<string>('')
  const baseUnverified = ref(false)
  const stored = shallowRef<Uint8Array[] | null>(null)
  const docs = shallowRef(new Map<string, Doc>())
  const currentKey = ref<string | null>(null)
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
  const buffer = ref<{ key: string; rev: number; via: 'sent' | 'received' } | null>(null)

  const writing = ref(false)
  const verifyExpected = shallowRef<Uint8Array | null>(null)
  const lastVerify = ref<VerifyResult | null>(null)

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

  /** The stored record a document is compared against. */
  function referenceOf(doc: Doc | null): Uint8Array | null {
    if (!doc || !stored.value) return null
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
    const ref = referenceOf(doc)
    if (doc.slot === null) return true
    return !!ref && diffOffsets(ref, doc.record).length > 0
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
      via: b.via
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
    if (!ensureSlotDoc(index)) return
    currentKey.value = slotKey(index)
    touch()
  }

  function openDoc(key: string): void {
    if (docs.value.has(key)) {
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
    const offsets = diffOffsets(doc.record, next)
    if (!offsets.length) return false
    const patch: Patch = {
      key,
      offsets,
      before: offsets.map((o) => doc.record[o]),
      after: offsets.map((o) => next[o])
    }
    doc.record = next
    bumpDoc(key)
    pushCommand(label, [patch], coalesce)
    afterChange(key)
    return true
  }

  function pushCommand(label: string, patches: Patch[], coalesce?: string): void {
    const top = undoStack.value[undoStack.value.length - 1]
    const now = Date.now()
    if (
      coalesce &&
      top?.coalesce === coalesce &&
      now - top.time < COALESCE_MS &&
      patches.length === 1 &&
      top.patches.length === 1 &&
      top.patches[0].key === patches[0].key
    ) {
      // Merge: keep the oldest "before" for each offset, take the newest "after".
      const merged = top.patches[0]
      patches[0].offsets.forEach((o, i) => {
        const j = merged.offsets.indexOf(o)
        if (j >= 0) merged.after[j] = patches[0].after[i]
        else {
          merged.offsets.push(o)
          merged.before.push(patches[0].before[i])
          merged.after.push(patches[0].after[i])
        }
      })
      top.time = now
      top.label = label
      undoStack.value = [...undoStack.value]
    } else {
      undoStack.value = [
        ...undoStack.value.slice(-499),
        { id: nextCommandId++, label, patches, time: now, coalesce }
      ]
    }
    redoStack.value = []
  }

  function applyPatches(patches: Patch[], dir: 'before' | 'after'): string | null {
    let lastKey: string | null = null
    for (const p of patches) {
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

  function undo(): void {
    const cmd = undoStack.value[undoStack.value.length - 1]
    if (!cmd) return
    undoStack.value = undoStack.value.slice(0, -1)
    redoStack.value = [...redoStack.value, cmd]
    const key = applyPatches(cmd.patches, 'before')
    if (key) {
      currentKey.value = key
      afterChange(key)
    }
  }

  function redo(): void {
    const cmd = redoStack.value[redoStack.value.length - 1]
    if (!cmd) return
    redoStack.value = redoStack.value.slice(0, -1)
    undoStack.value = [...undoStack.value, cmd]
    const key = applyPatches(cmd.patches, 'after')
    if (key) {
      currentKey.value = key
      afterChange(key)
    }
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
    edit(key, `Name → "${name.trim()}"`, (rec) => writeName(rec, name), `${key}:name`)
  }

  /** Edits any slot (null: the open setup) as one undo step, without opening it. */
  function editSlot(
    slot: number | null,
    label: string,
    mutate: (rec: Uint8Array) => void
  ): boolean {
    const doc = slot === null ? current.value : ensureSlotDoc(slot)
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

  // ---------------------------------------------------------------- loading

  async function loadBase(entry: LibraryEntry, record?: Uint8Array[]): Promise<void> {
    const records = record ?? parseDump(await window.mp8.library.read(entry.file)).records
    stored.value = records
    baseEntry.value = entry
    deviceChannel.value = entry.channel
    baseLabel.value =
      entry.source === 'app' ? 'image written by this app' : 'Dump All received from the MP8'
    baseUnverified.value = entry.source === 'app'
    pruneClean()
    touch()
  }

  /** A Dump Current: open it in the slot with the same name (undoable), or as a capture. */
  function receiveCurrent(entry: LibraryEntry, record: Uint8Array): void {
    deviceChannel.value = entry.channel
    const name = getName(record)
    const slot = findSlotByName(name)
    let key: string
    if (slot !== null) {
      const doc = ensureSlotDoc(slot)!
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
    if (verifyExpected.value) {
      const differing = diffOffsets(verifyExpected.value, bytes.subarray(6, -1))
      lastVerify.value = { ok: differing.length === 0, differing, time: Date.now() }
      verifyExpected.value = null
    }
    await loadBase(entry, dump.records)
  }

  /** Assigns a capture (or any document) to a slot: its record becomes that slot's draft. */
  function assignToSlot(key: string, slot: number): void {
    const src = docs.value.get(key)
    const target = ensureSlotDoc(slot)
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

  async function sendNow(): Promise<void> {
    const doc = current.value
    if (!doc || writing.value) return
    const key = doc.key
    const at = docRev(key)
    try {
      await window.mp8.midi.sendCurrent(buildCurrentDump(doc.record, deviceChannel.value))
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

  async function writeSlots(slots: number[]): Promise<void> {
    if (!slots.length || writing.value) return
    const image = buildImage(slots)
    const bytes = buildAllDump(image, deviceChannel.value)
    const label = slots
      .map((s) => `${slotLabel(s)}_${getName(image[s])}`)
      .join('+')
      .slice(0, 60)
    writing.value = true
    try {
      const result = await window.mp8.midi.writeAll(bytes, label)
      // The MP8 now holds this image; it becomes the base until a verifying Dump All arrives.
      const entries = await window.mp8.library.list()
      const entry = entries.find((e) => e.file === result.file) ?? null
      stored.value = image
      if (entry) baseEntry.value = entry
      baseLabel.value = 'image written by this app'
      baseUnverified.value = true
      verifyExpected.value = bytes.subarray(6, -1).slice()
      lastVerify.value = null
      for (const s of slots) {
        const doc = docs.value.get(slotKey(s))
        if (doc) doc.base = image[s].slice()
      }
      pruneClean()
      touch()
    } finally {
      writing.value = false
    }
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
      const offsets = diffOffsets(doc.record, result.record)
      if (!offsets.length) continue
      patches.push({
        key: doc.key,
        offsets,
        before: offsets.map((o) => doc.record[o]),
        after: offsets.map((o) => result.record[o])
      })
      doc.record = result.record
      bumpDoc(doc.key)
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
        const show = (r: Uint8Array): string => unit.map((x) => r[x]).join(':')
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
    baseUnverified,
    stored,
    storedNames,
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
    verifyExpected,
    lastVerify,
    pending,
    pendingSlots,
    conflicted,
    changedOffsets,
    changes,
    // actions
    recordAt,
    findSlotByName,
    referenceOf,
    isDirty,
    openSlot,
    openDoc,
    loadEntry,
    loadBase,
    onReceived,
    assignToSlot,
    discardDoc,
    undo,
    redo,
    setField,
    setBytes,
    setByte,
    setName,
    editSlot,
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
