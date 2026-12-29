<script setup lang="ts">
import { computed } from 'vue'
import { GLOBAL_SECTION, field } from '@shared/mp8/layout'
import FieldCell from './controls/FieldCell.vue'
import PedalTarget from './PedalTarget.vue'
import { useSession } from '../stores/session'
import { useUi } from '../stores/ui'

/** Setup-wide parameters: EQ, reverb type/time, pedal assignments, tuning. */
const session = useSession()
const ui = useUi()

const CARDS: { title: string; keys: string[]; hint?: string }[] = [
  { title: 'EQ', keys: ['eqLo', 'eqMidLo', 'eqMidHi', 'eqHi'], hint: 'Internal sounds only' },
  { title: 'Reverb', keys: ['reverbType', 'reverbTime'], hint: 'Shared by all internal zones' },
  { title: 'Setup', keys: ['masterVolume', 'knobMode', 'fnSwType', 'fnSw'] },
  { title: 'Pedals', keys: ['pedalHigh', 'footCc', 'expCc', 'wheelCc', 'leftPedal'] },
  { title: 'Tuning', keys: ['stretch', 'temperament', 'temperamentKey'] }
]

const rec = computed(() => {
  void session.rev
  return session.working!
})
const ref = computed(() => session.reference)
const rel = (k: string): number => field(GLOBAL_SECTION, k).rel
const val = (k: string): number => rec.value[rel(k)]
const refVal = (k: string): number | null => (ref.value ? ref.value[rel(k)] : null)
const changed = (k: string): boolean =>
  !!ref.value &&
  (val(k) !== refVal(k) || (k === 'pedalHigh' && val('pedalLow') !== refVal('pedalLow')))

const userTuning = computed(() => val('temperament') === 7)
const tuneKeys = Array.from({ length: 12 }, (_, i) => `tune${i}`)

const cards = computed(() =>
  CARDS.map((c) => ({
    ...c,
    keys: c.title === 'Tuning' && userTuning.value ? [...c.keys, ...tuneKeys] : c.keys
  }))
    .map((c) => ({ ...c, keys: ui.diffOnly ? c.keys.filter(changed) : c.keys }))
    .filter((c) => c.keys.length)
)
const nChanged = computed(
  () =>
    GLOBAL_SECTION.fields.filter(
      (f) => f.group !== 'hidden' && f.key !== 'pedalLow' && changed(f.key)
    ).length
)

const open = computed({
  get: () => !ui.collapsed.includes('Setup-wide') || ui.diffOnly,
  set: (v) => {
    ui.collapsed = v
      ? ui.collapsed.filter((n) => n !== 'Setup-wide')
      : [...ui.collapsed, 'Setup-wide']
  }
})

function set(k: string, v: number): void {
  session.setField(GLOBAL_SECTION, field(GLOBAL_SECTION, k), v)
}
</script>

<template>
  <section class="setup-panel">
    <button class="m-group m-toggle" @click="open = !open">
      {{ open ? '▾' : '▸' }} Setup-wide
      <span class="muted small">EQ · reverb · pedals · tuning</span>
      <span v-if="nChanged" class="m-group-changed">{{ nChanged }} changed</span>
    </button>
    <div v-if="open" class="sp-cards">
      <div v-for="c in cards" :key="c.title" class="sp-card">
        <div class="sp-title">
          {{ c.title }} <span v-if="c.hint" class="muted small">{{ c.hint }}</span>
        </div>
        <div class="sp-grid">
          <template v-for="k in c.keys" :key="k">
            <label class="m-label" :title="field(GLOBAL_SECTION, k).hint">{{
              field(GLOBAL_SECTION, k).label
            }}</label>
            <div class="m-cell" :class="{ changed: changed(k) }">
              <PedalTarget v-if="k === 'pedalHigh'" />
              <FieldCell
                v-else
                :field="field(GLOBAL_SECTION, k)"
                :value="val(k)"
                :ref-value="refVal(k)"
                :label="field(GLOBAL_SECTION, k).label"
                @set="(v) => set(k, v)"
              />
            </div>
          </template>
        </div>
      </div>
    </div>
  </section>
</template>
