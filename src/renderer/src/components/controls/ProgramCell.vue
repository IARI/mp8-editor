<script setup lang="ts">
import { computed, ref } from 'vue'
import { GM_PROGRAMS } from '@shared/mp8/layout'

/** Program change + bank select (MSB:LSB) as one control, with GM name search. */
const props = defineProps<{
  program: number
  msb: number
  lsb: number
  refValue?: { program: number; msb: number; lsb: number } | null
  disabled?: boolean
}>()
const emit = defineEmits<{ set: [value: { program: number; msb: number; lsb: number }] }>()

const open = ref(false)
const query = ref('')
const active = ref(0)
const changed = computed(
  () =>
    !!props.refValue &&
    (props.refValue.program !== props.program ||
      props.refValue.msb !== props.msb ||
      props.refValue.lsb !== props.lsb)
)
const label = computed(() => `${props.program + 1} ${GM_PROGRAMS[props.program]}`)

const options = computed(() => {
  const q = query.value.trim().toLowerCase()
  return GM_PROGRAMS.map((name, i) => ({ i, name })).filter(
    (o) => !q || o.name.toLowerCase().includes(q) || String(o.i + 1) === q
  )
})

function pick(i: number): void {
  open.value = false
  query.value = ''
  if (i !== props.program) emit('set', { program: i, msb: props.msb, lsb: props.lsb })
}
function onKey(e: KeyboardEvent): void {
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    open.value = true
    active.value = Math.min(options.value.length - 1, active.value + 1)
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    active.value = Math.max(0, active.value - 1)
  } else if (e.key === 'Enter' && options.value[active.value]) pick(options.value[active.value].i)
  else if (e.key === 'Escape') {
    open.value = false
    query.value = ''
  }
}
function onBank(e: Event): void {
  const m = /^\s*(\d{1,3})\s*[:/.\s]\s*(\d{1,3})\s*$/.exec((e.target as HTMLInputElement).value)
  if (!m) return
  const msb = Math.min(127, Number(m[1]))
  const lsb = Math.min(127, Number(m[2]))
  if (msb !== props.msb || lsb !== props.lsb) emit('set', { program: props.program, msb, lsb })
}
</script>

<template>
  <div class="program-cell" :class="{ changed }">
    <div class="combo">
      <input
        :value="open ? query : label"
        :placeholder="label"
        :disabled="disabled"
        spellcheck="false"
        :title="
          changed && refValue
            ? `Stored: ${refValue.program + 1} ${GM_PROGRAMS[refValue.program]} · bank ${refValue.msb}:${refValue.lsb}`
            : 'Type to search General MIDI names or a program number'
        "
        @focus="((open = true), (active = 0), (query = ''))"
        @blur="open = false"
        @input="((query = ($event.target as HTMLInputElement).value), (active = 0))"
        @keydown="onKey"
      />
      <ul v-if="open" class="combo-list">
        <li
          v-for="(o, n) in options.slice(0, 60)"
          :key="o.i"
          :class="{ active: n === active, current: o.i === program }"
          @mousedown.prevent="pick(o.i)"
        >
          <span class="muted">{{ o.i + 1 }}</span> {{ o.name }}
        </li>
        <li v-if="!options.length" class="muted">No match</li>
      </ul>
    </div>
    <input
      class="bank"
      :value="`${msb}:${lsb}`"
      :disabled="disabled"
      title="Bank select MSB:LSB (GM2 melodic = 121:0)"
      @change="onBank"
    />
  </div>
</template>
