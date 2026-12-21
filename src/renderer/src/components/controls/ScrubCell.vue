<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'

/**
 * Compact numeric control: drag horizontally, arrow keys (Shift = ×10), wheel while focused,
 * double-click or start typing to enter a value, Backspace resets to the default.
 */
const props = withDefaults(
  defineProps<{
    value: number
    min: number
    max: number
    format?: 'level' | 'centered' | 'pan' | 'raw'
    refValue?: number | null
    def?: number
    disabled?: boolean
    label?: string
    /** Custom display text (typed input is still parsed as a number). */
    display?: (v: number) => string
  }>(),
  {
    format: 'level',
    refValue: null,
    def: undefined,
    disabled: false,
    label: '',
    display: undefined
  }
)
const emit = defineEmits<{ set: [value: number] }>()

const root = ref<HTMLElement | null>(null)
const input = ref<HTMLInputElement | null>(null)
const editing = ref(false)
const draft = ref('')

const centered = computed(() => props.format === 'centered' || props.format === 'pan')
const changed = computed(() => props.refValue !== null && props.refValue !== props.value)

function fmt(v: number): string {
  if (props.display) return props.display(v)
  const d = v - 64
  if (props.format === 'pan') return d === 0 ? 'C' : d > 0 ? `R${d}` : `L${-d}`
  if (props.format === 'centered') return d === 0 ? '0' : d > 0 ? `+${d}` : `${d}`
  return String(v)
}

function parse(text: string): number | null {
  const t = text.trim().toUpperCase()
  if (props.format === 'pan') {
    if (t === 'C' || t === '0') return 64
    const m = /^([LR])\s*(\d+)$/.exec(t)
    if (m) return 64 + (m[1] === 'R' ? 1 : -1) * Number(m[2])
  }
  if (props.format === 'centered' && /^[+-]?\d+$/.test(t)) return 64 + Number(t)
  if (/^\d+$/.test(t)) return Number(t)
  return null
}

const clamp = (v: number): number => Math.max(props.min, Math.min(props.max, Math.round(v)))
function set(v: number): void {
  const c = clamp(v)
  if (c !== props.value) emit('set', c)
}

const fill = computed(() => {
  const span = props.max - props.min || 1
  if (!centered.value) return { left: 0, width: ((props.value - props.min) / span) * 100 }
  const mid = ((64 - props.min) / span) * 100
  const pos = ((props.value - props.min) / span) * 100
  return { left: Math.min(mid, pos), width: Math.abs(pos - mid) }
})
const refPos = computed(() =>
  props.refValue === null
    ? null
    : ((props.refValue - props.min) / (props.max - props.min || 1)) * 100
)

let drag: { x: number; v: number; moved: boolean; id: number } | null = null
function onDown(e: PointerEvent): void {
  if (props.disabled || editing.value || e.button !== 0) return
  drag = { x: e.clientX, v: props.value, moved: false, id: e.pointerId }
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  root.value?.focus()
}
function onMove(e: PointerEvent): void {
  if (!drag) return
  const dx = e.clientX - drag.x
  if (Math.abs(dx) > 2) drag.moved = true
  if (!drag.moved) return
  // Full range across ~250 px; Shift for fine control.
  const perPx = ((props.max - props.min) / 250) * (e.shiftKey ? 0.2 : 1)
  set(drag.v + dx * perPx)
}
function onUp(): void {
  drag = null
}

function onKey(e: KeyboardEvent): void {
  if (props.disabled || editing.value) return
  const step = e.shiftKey ? 10 : 1
  const actions: Record<string, () => void> = {
    ArrowUp: () => set(props.value + step),
    ArrowRight: () => set(props.value + step),
    ArrowDown: () => set(props.value - step),
    ArrowLeft: () => set(props.value - step),
    PageUp: () => set(props.value + 10),
    PageDown: () => set(props.value - 10),
    Home: () => set(props.min),
    End: () => set(props.max),
    Backspace: () => props.def !== undefined && set(props.def),
    Delete: () => props.def !== undefined && set(props.def),
    Enter: () => startEdit()
  }
  const a = actions[e.key]
  if (a) {
    e.preventDefault()
    a()
  } else if (e.key.length === 1 && /[\d+\-lrcLRC]/.test(e.key) && !e.ctrlKey && !e.metaKey) {
    e.preventDefault()
    startEdit(e.key)
  }
}

function onWheel(e: WheelEvent): void {
  if (props.disabled || document.activeElement !== root.value) return
  e.preventDefault()
  set(props.value + (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 10 : 1))
}

async function startEdit(initial?: string): Promise<void> {
  if (props.disabled) return
  draft.value = initial ?? (props.display ? String(props.value) : fmt(props.value))
  editing.value = true
  await nextTick()
  input.value?.focus()
  if (initial === undefined) input.value?.select()
}
function commit(): void {
  const v = parse(draft.value)
  editing.value = false
  if (v !== null) set(v)
  root.value?.focus()
}
function cancel(): void {
  editing.value = false
  root.value?.focus()
}
</script>

<template>
  <div
    ref="root"
    class="scrub"
    :class="{ changed, disabled, centered }"
    :tabindex="disabled ? -1 : 0"
    role="slider"
    :aria-label="label"
    :aria-valuemin="min"
    :aria-valuemax="max"
    :aria-valuenow="value"
    :title="
      (changed ? `Stored: ${fmt(refValue!)}. ` : '') +
      'Drag, arrow keys (Shift ×10), type a value; Backspace resets.'
    "
    @pointerdown="onDown"
    @pointermove="onMove"
    @pointerup="onUp"
    @pointercancel="onUp"
    @keydown="onKey"
    @wheel="onWheel"
    @dblclick="startEdit()"
  >
    <div class="scrub-fill" :style="{ left: fill.left + '%', width: fill.width + '%' }" />
    <div v-if="changed && refPos !== null" class="scrub-ref" :style="{ left: refPos + '%' }" />
    <input
      v-if="editing"
      ref="input"
      v-model="draft"
      class="scrub-input"
      @keydown.enter.prevent="commit"
      @keydown.esc.prevent="cancel"
      @keydown.stop
      @blur="commit"
    />
    <span v-else class="scrub-value">{{ fmt(value) }}</span>
  </div>
</template>
