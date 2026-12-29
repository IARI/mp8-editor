<script setup lang="ts">
import { computed, ref, watchPostEffect } from 'vue'
import { MODES } from '../arrangeModes'
import type { ArrangeMode, Plan } from '../stores/arrange'

/** The label at the pointer: says in words what a drop would do. */
const props = defineProps<{
  mode: ArrangeMode
  name: string
  plan: Plan | null
  x: number
  y: number
  /** Picked up without holding the mouse button, so letters choose the mode. */
  picked: boolean
}>()

const el = ref<HTMLElement | null>(null)
const pos = ref({ x: 0, y: 0 })
watchPostEffect(() => {
  const w = el.value?.offsetWidth ?? 0
  const h = el.value?.offsetHeight ?? 0
  void props.plan
  const right = props.x + 18
  const below = props.y + 20
  pos.value = {
    x: Math.min(right, window.innerWidth - w - 8),
    y: below + h > window.innerHeight - 8 ? props.y - h - 14 : below
  }
})
const status = computed(() => props.plan?.status ?? 'none')
const sign = computed(() =>
  status.value === 'blocked' ? '⊘' : status.value === 'confirm' ? '⚠' : MODES[props.mode].icon
)
</script>

<template>
  <div
    ref="el"
    class="drop-card"
    :class="[`mode-${mode}`, `is-${status}`]"
    :style="{ transform: `translate(${pos.x}px, ${pos.y}px)` }"
  >
    <div class="drop-head">
      <span class="drop-sign" aria-hidden="true">{{ sign }}</span>
      <b>{{ status === 'blocked' ? 'Not possible' : MODES[mode].title }}</b>
    </div>
    <div class="drop-title">{{ plan ? plan.title : MODES[mode].start(name) }}</div>
    <div v-for="n in plan?.notes" :key="n" class="drop-note">{{ n }}</div>
    <div class="drop-keys">
      <template v-if="picked">
        <span v-for="(m, k) in MODES" :key="k" :class="{ on: k === mode }"
          ><kbd>{{ m.letter }}</kbd> {{ m.short }}</span
        >
      </template>
      <template v-else>
        <span
          v-for="(m, k) in MODES"
          v-show="m.key || mode !== 'swap'"
          :key="k"
          :class="{ on: k === mode }"
          ><kbd v-if="m.key">{{ m.key }}</kbd> {{ m.short }}</span
        >
      </template>
      <span><kbd>Esc</kbd> cancel</span>
    </div>
  </div>
</template>
