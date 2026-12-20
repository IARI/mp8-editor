<script setup lang="ts">
import { computed } from 'vue'
import { formatValue, readField, type SectionDef } from '@shared/mp8/layout'
import { useSession } from '../stores/session'
import { zoneColor } from '../zoneColors'

const props = defineProps<{ section: SectionDef }>()
const session = useSession()

const rows = computed(() => {
  void session.rev
  const rec = session.working!
  const ref = session.reference
  return props.section.fields.map((f) => {
    const value = readField(rec, props.section, f)
    const refValue = ref ? readField(ref, props.section, f) : value
    return { f, value, refValue, changed: value !== refValue }
  })
})
const onRow = computed(() => rows.value.find((r) => r.f.key === 'on'))
const valueRows = computed(() => rows.value.filter((r) => r.f.key !== 'on'))
const isOn = computed(() => !onRow.value || onRow.value.value === 1)
const changedCount = computed(() => rows.value.filter((r) => r.changed).length)

function toggle(): void {
  const r = onRow.value
  if (r) session.setField(props.section, r.f, r.value ? 0 : 1)
}
</script>

<template>
  <article
    class="card"
    :class="{ off: !isOn }"
    :style="{ '--zone': zoneColor(section.zone) }"
  >
    <header class="card-head">
      <span class="zone-dot" :class="section.kind" />
      <h4>{{ section.label }}</h4>
      <button
        v-if="onRow"
        class="onoff"
        :class="{ on: isOn, changed: onRow.changed }"
        :title="`${onRow.f.hint ?? ''}${onRow.changed ? `\nStored: ${formatValue(onRow.f, onRow.refValue)}` : ''}`"
        @click="toggle"
      >
        {{ isOn ? 'ON' : 'OFF' }}
      </button>
      <span v-if="changedCount" class="badge">{{ changedCount }} changed</span>
    </header>
    <div v-for="r in valueRows" :key="r.f.key" class="field" :class="{ changed: r.changed }">
      <label :title="r.f.hint">
        {{ r.f.label }}
        <span
          class="conf"
          :class="r.f.confidence"
          :title="
            r.f.confidence === 'verified'
              ? 'Verified against the MIDI the MP8 sends'
              : 'Inferred from the byte layout, not yet confirmed'
          "
        />
      </label>
      <input
        type="range"
        :min="r.f.min"
        :max="r.f.max"
        :value="r.value"
        @input="
          session.setField(section, r.f, Number(($event.target as HTMLInputElement).value))
        "
      />
      <span class="value">{{ formatValue(r.f, r.value) }}</span>
      <button
        v-if="r.changed"
        class="was"
        :title="'Reset to stored value'"
        @click="session.setField(section, r.f, r.refValue)"
      >
        was {{ formatValue(r.f, r.refValue) }}
      </button>
    </div>
  </article>
</template>
