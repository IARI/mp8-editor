<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{ value: number; refValue?: number | null; disabled?: boolean; max?: number }>(),
  { refValue: null, disabled: false, max: 12 }
)
const emit = defineEmits<{ set: [value: number] }>()
const changed = computed(() => props.refValue != null && props.refValue !== props.value)
const set = (v: number): void => {
  const c = Math.max(0, Math.min(props.max, v))
  if (c !== props.value) emit('set', c)
}
</script>

<template>
  <div
    class="stepper"
    :class="{ changed }"
    :title="changed ? `Stored: ±${refValue}` : 'Pitch bend range in semitones'"
  >
    <button :disabled="disabled || value <= 0" tabindex="-1" @click="set(value - 1)">−</button>
    <span
      tabindex="0"
      @keydown.up.prevent="set(value + 1)"
      @keydown.down.prevent="set(value - 1)"
      @keydown.right.prevent="set(value + 1)"
      @keydown.left.prevent="set(value - 1)"
      >±{{ value }}</span
    >
    <button :disabled="disabled || value >= max" tabindex="-1" @click="set(value + 1)">+</button>
  </div>
</template>
