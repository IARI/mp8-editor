import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import { useDebounceFn } from '@vueuse/core'
import {
  buildCurrentDump,
  getName,
  parseDump,
  setName as writeName,
  slotLabel
} from '@shared/mp8/sysex'
import { writeField, type FieldDef, type SectionDef } from '@shared/mp8/layout'
import type { LibraryEntry } from '@shared/api'

export type Origin =
  | { kind: 'slot'; index: number }
  | { kind: 'capture'; file: string; time: number }
  | null

/**
 * The editing session: the 256 stored setups from the newest Dump All, and one working record
 * that is edited and sent to the MP8's edit buffer.
 *
 * Typed arrays are not deeply reactive, so every mutation bumps `rev`, which computeds read.
 */
export const useSession = defineStore('session', () => {
  const libraryFile = ref<string | null>(null)
  const stored = shallowRef<Uint8Array[] | null>(null)
  const working = shallowRef<Uint8Array | null>(null)
  const origin = ref<Origin>(null)
  /** Stored slot the working record is compared against. */
  const referenceIndex = ref<number | null>(null)
  const rev = ref(0)
  const live = ref(true)
  const sending = ref(false)
  const lastSent = ref<number | null>(null)
  const sendError = ref<string | null>(null)
  const dirtySinceSend = ref(false)

  const reference = computed(() =>
    referenceIndex.value !== null && stored.value ? stored.value[referenceIndex.value] : null
  )
  const workingName = computed(() => {
    void rev.value
    return working.value ? getName(working.value) : ''
  })
  const storedNames = computed(() => stored.value?.map(getName) ?? [])

  function findSlotByName(name: string): number | null {
    const i = storedNames.value.findIndex((n) => n === name)
    return i >= 0 ? i : null
  }

  async function loadFile(entry: LibraryEntry): Promise<void> {
    const dump = parseDump(await window.mp8.library.read(entry.file))
    if (dump.kind === 'all') {
      stored.value = dump.records
      libraryFile.value = entry.file
      if (origin.value?.kind === 'capture' && working.value)
        referenceIndex.value ??= findSlotByName(getName(working.value))
    } else openCapture(entry.file, entry.mtime, dump.records[0])
  }

  function openSlot(index: number): void {
    if (!stored.value) return
    working.value = stored.value[index].slice()
    origin.value = { kind: 'slot', index }
    referenceIndex.value = index
    dirtySinceSend.value = true
    rev.value++
  }

  function openCapture(file: string, time: number, record: Uint8Array): void {
    working.value = record.slice()
    origin.value = { kind: 'capture', file, time }
    referenceIndex.value = findSlotByName(getName(record))
    dirtySinceSend.value = false
    rev.value++
  }

  const sendNow = async (): Promise<void> => {
    if (!working.value) return
    sending.value = true
    try {
      await window.mp8.midi.send(buildCurrentDump(working.value))
      lastSent.value = Date.now()
      sendError.value = null
      dirtySinceSend.value = false
    } catch (e) {
      sendError.value = (e as Error).message.replace(/^Error invoking remote method '[^']+': /, '')
    } finally {
      sending.value = false
    }
  }
  const sendDebounced = useDebounceFn(sendNow, 150)

  function touched(): void {
    rev.value++
    dirtySinceSend.value = true
    if (live.value) sendDebounced()
  }

  function setField(section: SectionDef, field: FieldDef, value: number): void {
    if (!working.value) return
    writeField(working.value, section, field, value)
    touched()
  }

  function setByte(offset: number, value: number): void {
    if (!working.value) return
    working.value[offset] = Math.max(0, Math.min(127, Math.round(value)))
    touched()
  }

  function setName(name: string): void {
    if (!working.value) return
    writeName(working.value, name)
    touched()
  }

  function revertToReference(): void {
    if (!reference.value) return
    working.value = reference.value.slice()
    touched()
  }

  const originLabel = computed(() => {
    const o = origin.value
    if (!o) return ''
    if (o.kind === 'slot') return `Stored setup ${slotLabel(o.index)}`
    return `Dump Current received ${new Date(o.time).toLocaleString()}`
  })

  return {
    libraryFile,
    stored,
    storedNames,
    working,
    workingName,
    origin,
    originLabel,
    referenceIndex,
    reference,
    rev,
    live,
    sending,
    lastSent,
    sendError,
    dirtySinceSend,
    loadFile,
    openSlot,
    openCapture,
    sendNow,
    setField,
    setByte,
    setName,
    revertToReference
  }
})
