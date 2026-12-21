<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { GLOBAL_SPAN, SECTIONS, fieldAt, formatValue } from '@shared/mp8/layout'
import { NAME_LENGTH, NAME_OFFSET } from '@shared/mp8/sysex'
import { useSession } from '../stores/session'
import { useUi } from '../stores/ui'
import { zoneColor } from '../zoneColors'

const session = useSession()
const ui = useUi()
const selected = ref<number | null>(ui.focusByte)
watch(
  () => ui.focusByte,
  (b) => (selected.value = b)
)
const onlyChanged = ref(false)

const groups = computed(() => [
  { id: 'global', label: 'Global', span: GLOBAL_SPAN, color: '#8a8f98' },
  ...SECTIONS.map((s) => ({ id: s.id, label: s.label, span: s.span, color: zoneColor(s.zone) }))
])

const bytes = computed(() => {
  void session.rev
  const rec = session.working!
  const ref = session.reference
  return Array.from(rec, (v, i) => {
    const known = fieldAt(i)
    const isName = i >= NAME_OFFSET && i < NAME_OFFSET + NAME_LENGTH
    return {
      i,
      v,
      ref: ref ? ref[i] : v,
      changed: ref ? ref[i] !== v : false,
      known: known ? `${known.section.label} · ${known.field.label}` : isName ? 'Setup name' : null
    }
  })
})

const visibleGroups = computed(() =>
  groups.value
    .map((g) => ({ ...g, bytes: bytes.value.slice(g.span[0], g.span[1]) }))
    .filter((g) => !onlyChanged.value || g.bytes.some((b) => b.changed))
)

const sel = computed(() => (selected.value === null ? null : bytes.value[selected.value]))
const selField = computed(() => (selected.value === null ? undefined : fieldAt(selected.value)))
const hex = (v: number) => v.toString(16).padStart(2, '0').toUpperCase()

function nudge(delta: number): void {
  if (!sel.value) return
  session.setByte(sel.value.i, sel.value.v + delta)
}
</script>

<template>
  <section class="hexview">
    <div class="hex-toolbar">
      <h3>Raw bytes</h3>
      <label class="toggle small">
        <input v-model="onlyChanged" type="checkbox" />
        <span>Only sections with changes</span>
      </label>
      <span class="muted small">
        Click a byte to inspect it. With Live on, nudging an unknown byte lets you hear what it
        does.
      </span>
    </div>

    <div class="hex-body">
      <div class="hex-groups">
        <div v-for="g in visibleGroups" :key="g.id" class="hex-group">
          <div class="hex-group-label" :style="{ color: g.color }">
            {{ g.label }} <span class="muted">@{{ g.span[0] }}</span>
          </div>
          <div class="hex-bytes">
            <button
              v-for="b in g.bytes"
              :key="b.i"
              class="hex-byte"
              :class="{ changed: b.changed, known: b.known, sel: b.i === selected }"
              :title="`#${b.i}  ${b.v}${b.known ? '  · ' + b.known : ''}`"
              @click="selected = b.i"
            >
              {{ hex(b.v) }}
            </button>
          </div>
        </div>
      </div>

      <aside v-if="sel" class="hex-inspector">
        <div class="muted small">Offset</div>
        <div class="big">#{{ sel.i }}</div>
        <div class="muted small">Meaning</div>
        <div>{{ sel.known ?? 'unknown' }}</div>
        <div class="muted small">Value</div>
        <div class="big">
          {{ sel.v }} <span class="muted">0x{{ hex(sel.v) }}</span>
          <template v-if="selField"> · {{ formatValue(selField.field, sel.v) }}</template>
        </div>
        <div v-if="sel.changed" class="muted small">
          Stored value: {{ sel.ref }} (0x{{ hex(sel.ref) }})
        </div>
        <div class="nudge">
          <button class="btn" @click="nudge(-1)">−1</button>
          <input
            type="number"
            min="0"
            max="127"
            :value="sel.v"
            @change="session.setByte(sel.i, Number(($event.target as HTMLInputElement).value))"
          />
          <button class="btn" @click="nudge(1)">+1</button>
        </div>
        <button v-if="sel.changed" class="link small" @click="session.setByte(sel.i, sel.ref)">
          Reset to stored value
        </button>
      </aside>
    </div>
  </section>
</template>
