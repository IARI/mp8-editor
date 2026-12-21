<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { noteName, parseNote } from '@shared/mp8/layout'
import { useUi } from '../../stores/ui'

/**
 * Note value: type "C4" / "f#5", arrow keys move a semitone (Shift = octave). While focused,
 * clicking a key on the keyboard map or playing a note on the MP8 sets it (MIDI learn).
 */
const props = defineProps<{
  value: number
  refValue?: number | null
  target: string
  disabled?: boolean
}>()
const emit = defineEmits<{ set: [value: number] }>()
const ui = useUi()

const text = ref(noteName(props.value))
watch(
  () => props.value,
  (v) => (text.value = noteName(v))
)
const changed = computed(() => props.refValue != null && props.refValue !== props.value)
const learning = computed(() => ui.noteTarget?.id === props.target)
const invalid = ref(false)

function set(v: number): void {
  const c = Math.max(0, Math.min(127, v))
  if (c !== props.value) emit('set', c)
  text.value = noteName(c)
}
function commit(): void {
  const n = parseNote(text.value)
  invalid.value = n === null
  if (n !== null) set(n)
}
function onKey(e: KeyboardEvent): void {
  const step = e.shiftKey ? 12 : 1
  if (e.key === 'ArrowUp') {
    e.preventDefault()
    set(props.value + step)
  } else if (e.key === 'ArrowDown') {
    e.preventDefault()
    set(props.value - step)
  } else if (e.key === 'Enter') commit()
}
function onFocus(): void {
  ui.noteTarget = { id: props.target, set: (n: number) => set(n) }
}
function onBlur(): void {
  commit()
  if (ui.noteTarget?.id === props.target) ui.noteTarget = null
}
</script>

<template>
  <input
    v-model="text"
    class="note-cell"
    :class="{ changed, invalid, learning }"
    :disabled="disabled"
    spellcheck="false"
    :title="
      (changed ? `Stored: ${noteName(refValue!)}. ` : '') +
      'Type a note (C4, F#5), ↑/↓ semitone, Shift octave. While focused, click a key or play the MP8.'
    "
    @keydown="onKey"
    @focus="onFocus"
    @blur="onBlur"
  />
</template>
