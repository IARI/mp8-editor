<script setup lang="ts">
import { computed, ref } from 'vue'
import { onClickOutside } from '@vueuse/core'
import { EFX_RATE_MEANING, SECTIONS, field, formatValue, type SectionDef } from '@shared/mp8/layout'
import { positionOf, soundAt, soundLabel } from '@shared/mp8/sounds'
import { canMirror, partValue, sameParts, sectionOf, type Part } from '@shared/mp8/mirror'
import PickerCell from './controls/PickerCell.vue'
import FieldCell from './controls/FieldCell.vue'
import ChannelCell from './controls/ChannelCell.vue'
import ProgramCell from './controls/ProgramCell.vue'
import { useSession } from '../stores/session'
import { useUi } from '../stores/ui'
import { SOUND_GROUPS } from '../instruments'
import { isNeutral, type RowDef } from '../zoneRows'

/**
 * One parameter of one zone. INT and MIDI are a single control while the zone is mirrored and both
 * hold the same value, otherwise two halves (INT left, MIDI right) in the same place.
 */
const props = defineProps<{ zone: number; row: RowDef }>()
const session = useSession()
const ui = useUi()

const rec = computed(() => {
  void session.rev
  return session.working!
})
const stored = computed(() => session.reference)
const sec = (p: Part): SectionDef => sectionOf(props.zone, p)
const isOn = (p: Part): boolean => partValue(rec.value, props.zone, p, 'on') === 1

const parts = computed(() =>
  (['int', 'ext'] as const).filter((p) => props.row[p] && (ui.showOff || ui.diffOnly || isOn(p)))
)
/** The zone is mirrored and both parts are in the same state, so they can share a control. */
const pair = computed(
  () => parts.value.length === 2 && ui.isMirrored(props.zone) && isOn('int') === isOn('ext')
)
const same = computed(
  () => !!props.row.int && !!props.row.ext && sameParts(rec.value, props.zone, props.row.int)
)

/**
 * The part edited on its own. It keeps the halves apart while its value passes that of the other
 * one, and keeps the element that is being dragged in place when a shared control splits.
 */
const solo = ref<Part | null>(null)
const merged = computed(() => pair.value && same.value && !solo.value)

const items = computed(() => {
  if (merged.value) return [{ part: 'int' as Part, id: 'main' }]
  if (parts.value.length < 2) return parts.value.map((part) => ({ part, id: 'main' }))
  const main = solo.value ?? 'int'
  return parts.value.map((part) => ({ part, id: part === main ? 'main' : 'side' }))
})

const keyOf = (p: Part): string => props.row[p]!
const val = (p: Part, key = keyOf(p)): number => partValue(rec.value, props.zone, p, key)
const storedVal = (p: Part, key = keyOf(p)): number | null =>
  stored.value ? partValue(stored.value, props.zone, p, key) : null

function changed(p: Part): boolean {
  if (!stored.value) return false
  const key = keyOf(p)
  const keys =
    key === 'program'
      ? ['program', 'bankMsb', 'bankLsb']
      : key === 'sound'
        ? ['sound', 'soundBank']
        : [key]
  return keys.some((k) => val(p, k) !== storedVal(p, k))
}
/** Stored value to compare with; a shared control also shows changes of its MIDI side. */
function refOf(p: Part): number | null {
  return merged.value && !changed('int') && changed('ext') ? storedVal('ext') : storedVal(p)
}
const neutral = (p: Part): boolean =>
  !changed(p) && !(merged.value && changed('ext')) && isNeutral(props.zone, p, keyOf(p), val(p))

const label = (p: Part): string =>
  merged.value ? `Zone ${props.zone} · ${props.row.label}` : `${sec(p).label} · ${props.row.label}`
const hint = computed(() => {
  if (props.row.id !== 'efxRate') return undefined
  const t = val('int', 'efxType')
  const meaning = EFX_RATE_MEANING[t]
  return meaning ? `For ${field(sec('int'), 'efxType').options![t]}: ${meaning}` : undefined
})

function set(p: Part, v: number): void {
  if (merged.value) return session.setMirrored(props.zone, 'int', keyOf('int'), v)
  if (pair.value) solo.value ??= 'int'
  session.setField(sec(p), field(sec(p), keyOf(p)), v)
}

/** Alt takes one side out of a shared control: the half under the pointer. */
function onDown(e: PointerEvent): void {
  if (!e.altKey || e.button !== 0 || !merged.value) return
  const box = (e.currentTarget as HTMLElement).getBoundingClientRect()
  solo.value = e.clientX > box.left + box.width / 2 ? 'ext' : 'int'
}
function onLeave(e: FocusEvent): void {
  if ((e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) return
  // Equal halves join again. Others keep their order, a click may just be moving between them.
  if (same.value) solo.value = null
}

// ------------------------------------------------------------ matching

const root = ref<HTMLElement | null>(null)
const matching = ref(false)
onClickOutside(root, () => (matching.value = false))
const show = (p: Part): string => formatValue(field(sec(p), keyOf(p)), val(p))
const fits = (p: Part): boolean => canMirror(props.zone, p, keyOf(p), val(p))
function match(p: Part): void {
  matching.value = false
  solo.value = null
  session.setMirrored(props.zone, p, keyOf(p), val(p))
}

// ------------------------------------------------------------ sound, program, channel

const at = (p: Part, key: string): number => sec(p).base + field(sec(p), key).rel

// Internal sound: the list works on panel list positions; the record stores bank:number.
const soundPos = (r: Uint8Array): number | null =>
  positionOf(r[at('int', 'soundBank')], r[at('int', 'sound')])
const soundText = (r: Uint8Array): string =>
  soundLabel(r[at('int', 'soundBank')], r[at('int', 'sound')])
function setSound(pos: number): void {
  const id = soundAt(pos)
  session.setBytes(
    `${sec('int').label} · Sound → ${soundLabel(id.bank, id.number)}`,
    { [at('int', 'soundBank')]: id.bank, [at('int', 'sound')]: id.number },
    `${sec('int').id}:sound`
  )
}

const program = (r: Uint8Array): { program: number; msb: number; lsb: number } => ({
  program: r[at('ext', 'program')],
  msb: r[at('ext', 'bankMsb')],
  lsb: r[at('ext', 'bankLsb')]
})
function setProgram(p: { program: number; msb: number; lsb: number }): void {
  session.setBytes(
    `${sec('ext').label} · Program → ${p.program + 1} (${p.msb}:${p.lsb})`,
    {
      [at('ext', 'program')]: p.program,
      [at('ext', 'bankMsb')]: p.msb,
      [at('ext', 'bankLsb')]: p.lsb
    },
    `${sec('ext').id}:program`
  )
}
/** Another active MIDI part sends on the same channel. */
const channelClash = computed(
  () =>
    props.row.id === 'channel' &&
    isOn('ext') &&
    SECTIONS.some(
      (s) =>
        s.kind === 'external' &&
        s.zone !== props.zone &&
        partValue(rec.value, s.zone, 'ext', 'on') === 1 &&
        partValue(rec.value, s.zone, 'ext', 'channel') === val('ext')
    )
)
</script>

<template>
  <div
    ref="root"
    class="z-cell"
    :class="{ split: items.length === 2 }"
    :title="hint"
    @pointerdown.capture="onDown"
    @focusout="onLeave"
    @keydown.esc="matching = false"
  >
    <div
      v-for="{ part, id } in items"
      :key="id"
      class="z-part"
      :class="{
        off: !isOn(part),
        neutral: neutral(part),
        right: items.length === 2 && part === 'ext'
      }"
    >
      <PickerCell
        v-if="keyOf(part) === 'sound'"
        :value="soundPos(rec)"
        :groups="SOUND_GROUPS"
        :text="soundText(rec)"
        what="sounds"
        :label="label(part)"
        :stored="changed(part) ? soundText(stored!) : null"
        :stored-value="stored ? soundPos(stored) : null"
        audible
        @set="setSound"
      />
      <ProgramCell
        v-else-if="keyOf(part) === 'program'"
        v-bind="program(rec)"
        :ref-value="stored ? program(stored) : null"
        :label="label(part)"
        @set="setProgram"
      />
      <ChannelCell
        v-else-if="keyOf(part) === 'channel'"
        :value="val(part)"
        :ref-value="storedVal(part)"
        :conflict="channelClash"
        @set="(v) => set(part, v)"
      />
      <FieldCell
        v-else
        :field="field(sec(part), keyOf(part))"
        :value="val(part)"
        :ref-value="refOf(part)"
        :label="label(part)"
        :target="`${zone}:${row.id}:${id}`"
        @set="(v) => set(part, v)"
      />
    </div>
    <button
      v-if="pair && !same"
      class="z-differs"
      :aria-label="`Zone ${zone} ${row.label}: INT and MIDI differ, match them`"
      :aria-expanded="matching"
      title="INT and MIDI differ. Click to match them."
      @click="matching = !matching"
    >
      ≠
    </button>
    <div v-if="matching && pair && !same" class="z-match">
      <button
        v-for="p in ['int', 'ext'] as const"
        :key="p"
        class="btn small"
        :disabled="!fits(p)"
        :title="fits(p) ? undefined : 'The other part has no such value'"
        @click="match(p)"
      >
        Both {{ show(p) }} ({{ p === 'int' ? 'INT' : 'MIDI' }})
      </button>
    </div>
  </div>
</template>
