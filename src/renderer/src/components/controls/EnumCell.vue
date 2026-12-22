<script setup lang="ts">
import { computed } from 'vue'

/**
 * Choice control: a toggle button for two options (Off/On), a dropdown otherwise. Values the MP8
 * uses as markers (`special`, e.g. 127 = "not set") are listed after the regular options.
 */
const props = withDefaults(
  defineProps<{
    value: number
    options: string[]
    special?: Record<number, string>
    refValue?: number | null
    disabled?: boolean
    label?: string
  }>(),
  { special: undefined, refValue: null, disabled: false, label: '' }
)
const emit = defineEmits<{ set: [value: number] }>()

const changed = computed(() => props.refValue !== null && props.refValue !== props.value)
const name = (v: number | null): string =>
  v === null ? '' : (props.special?.[v] ?? props.options[v] ?? `#${v}`)
const isToggle = computed(
  () => props.options.length === 2 && !props.special && (props.value === 0 || props.value === 1)
)
const choices = computed(() => {
  const list = props.options.map((label, value) => ({ value, label })).filter((c) => c.label !== '')
  for (const [v, label] of Object.entries(props.special ?? {}))
    list.push({ value: Number(v), label })
  if (!list.some((c) => c.value === props.value))
    list.push({ value: props.value, label: `#${props.value}` })
  return list
})
const tip = computed(
  () =>
    `${props.label}${changed.value ? ` · stored: ${name(props.refValue)}` : ''}`.trim() || undefined
)
</script>

<template>
  <button
    v-if="isToggle"
    class="enum-toggle"
    :class="{ on: value === 1, changed }"
    :disabled="disabled"
    :title="tip"
    @click="emit('set', value ? 0 : 1)"
  >
    {{ options[value] }}
  </button>
  <select
    v-else
    class="enum-select"
    :class="{ changed }"
    :disabled="disabled"
    :title="tip"
    :value="value"
    @change="emit('set', Number(($event.target as HTMLSelectElement).value))"
  >
    <option v-for="c in choices" :key="c.value" :value="c.value">{{ c.label }}</option>
  </select>
</template>
