<script setup lang="ts">
import { computed } from 'vue'
import { GM_PROGRAMS } from '@shared/mp8/layout'
import PickerCell from './PickerCell.vue'
import { PROGRAM_GROUPS } from '../../instruments'

/** Program change + bank select (MSB:LSB) as one control. */
const props = defineProps<{
  program: number
  msb: number
  lsb: number
  refValue?: { program: number; msb: number; lsb: number } | null
  label?: string
}>()
const emit = defineEmits<{ set: [value: { program: number; msb: number; lsb: number }] }>()

const programText = (p: number): string => `${p + 1} ${GM_PROGRAMS[p]}`
const programChanged = computed(() => !!props.refValue && props.refValue.program !== props.program)
const bankChanged = computed(
  () => !!props.refValue && (props.refValue.msb !== props.msb || props.refValue.lsb !== props.lsb)
)

function onBank(e: Event): void {
  const m = /^\s*(\d{1,3})\s*[:/.\s]\s*(\d{1,3})\s*$/.exec((e.target as HTMLInputElement).value)
  if (!m) return
  const msb = Math.min(127, Number(m[1]))
  const lsb = Math.min(127, Number(m[2]))
  if (msb !== props.msb || lsb !== props.lsb) emit('set', { program: props.program, msb, lsb })
}
</script>

<template>
  <div class="program-cell">
    <PickerCell
      :value="program"
      :groups="PROGRAM_GROUPS"
      :text="programText(program)"
      what="General MIDI programs"
      :label="label"
      :stored="programChanged ? programText(refValue!.program) : null"
      :stored-value="refValue?.program"
      audible
      @set="(p) => emit('set', { program: p, msb, lsb })"
    />
    <input
      class="bank"
      :class="{ changed: bankChanged }"
      :value="`${msb}:${lsb}`"
      :title="
        (bankChanged ? `Stored: ${refValue!.msb}:${refValue!.lsb}. ` : '') +
        'Bank select MSB:LSB (GM2 melodic = 121:0)'
      "
      @change="onBank"
    />
  </div>
</template>
