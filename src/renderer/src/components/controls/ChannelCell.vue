<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  value: number
  refValue?: number | null
  conflict?: boolean
  disabled?: boolean
}>()
const emit = defineEmits<{ set: [value: number] }>()
const changed = computed(() => props.refValue != null && props.refValue !== props.value)
</script>

<template>
  <div class="channel-cell" :class="{ changed }">
    <select
      :value="value"
      :disabled="disabled"
      :title="changed ? `Stored: Ch ${refValue! + 1}` : 'MIDI transmit channel'"
      @change="emit('set', Number(($event.target as HTMLSelectElement).value))"
    >
      <option v-for="c in 16" :key="c" :value="c - 1">Ch {{ c }}</option>
    </select>
    <span v-if="conflict" class="badge warn" title="Another active MIDI zone sends on this channel"
      >shared</span
    >
  </div>
</template>
