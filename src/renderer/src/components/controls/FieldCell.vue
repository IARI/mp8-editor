<script setup lang="ts">
import { computed } from 'vue'
import { formatValue, type FieldDef } from '@shared/mp8/layout'
import ScrubCell from './ScrubCell.vue'
import EnumCell from './EnumCell.vue'
import NoteCell from './NoteCell.vue'
import BendStepper from './BendStepper.vue'
import PickerCell from './PickerCell.vue'
import { controllerGroups } from '../../instruments'

/** Picks the right control for a layout field. `value`/`refValue` are raw record bytes. */
const props = withDefaults(
  defineProps<{
    field: FieldDef
    value: number
    refValue?: number | null
    label?: string
    /** Id used by MIDI learn / click-to-set for note fields. */
    target?: string
    disabled?: boolean
  }>(),
  { refValue: null, label: '', target: '', disabled: false }
)
const emit = defineEmits<{ set: [value: number] }>()

const f = computed(() => props.field)
const v = computed(() => (f.value.bit0 ? props.value & 1 : props.value))
const r = computed(() =>
  props.refValue === null ? null : f.value.bit0 ? props.refValue & 1 : props.refValue
)
const kind = computed(() => {
  const fmt = f.value.format
  if (fmt === 'enum' || fmt === 'bool') return 'enum'
  if (fmt === 'note') return 'note'
  if (fmt === 'bend') return 'bend'
  if (fmt === 'cc') return 'controller'
  return 'scrub'
})
const controllers = computed(() => controllerGroups(f.value))
const options = computed(() => f.value.options ?? ['Off', 'On'])
const scrubFormat = computed(() => {
  const fmt = f.value.format
  return fmt === 'level' || fmt === 'centered' || fmt === 'pan' ? fmt : 'raw'
})
const display = (x: number): string => formatValue(f.value, x)
const tip = computed(() => [props.label, f.value.hint].filter(Boolean).join(' — '))
</script>

<template>
  <EnumCell
    v-if="kind === 'enum'"
    :value="v"
    :options="options"
    :special="f.special"
    :ref-value="r"
    :disabled="disabled"
    :label="tip"
    @set="(x) => emit('set', x)"
  />
  <NoteCell
    v-else-if="kind === 'note'"
    :value="v"
    :ref-value="r"
    :target="target"
    @set="(x) => emit('set', x)"
  />
  <BendStepper
    v-else-if="kind === 'bend'"
    :value="v"
    :ref-value="r"
    :max="f.max"
    :disabled="disabled"
    @set="(x) => emit('set', x)"
  />
  <PickerCell
    v-else-if="kind === 'controller'"
    :value="v"
    :groups="controllers"
    :text="display(v)"
    what="controllers"
    :label="tip"
    :stored="r !== null && r !== v ? display(r) : null"
    :stored-value="r"
    :disabled="disabled"
    @set="(x) => emit('set', x)"
  />
  <ScrubCell
    v-else
    :value="v"
    :min="f.min"
    :max="f.max"
    :format="scrubFormat"
    :def="f.def"
    :ref-value="r"
    :label="tip"
    :display="display"
    :disabled="disabled"
    @set="(x) => emit('set', x)"
  />
</template>
