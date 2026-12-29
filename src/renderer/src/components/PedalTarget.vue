<script setup lang="ts">
import { computed } from 'vue'
import { getName, slotLabel } from '@shared/mp8/sysex'
import { pedalTarget } from '@shared/mp8/pedal'
import { useSession } from '../stores/session'
import { useUi } from '../stores/ui'
import RemoteControl from './RemoteControl.vue'

/** Chooses where the foot switch goes from the open setup. */
const session = useSession()
const ui = useUi()

const slot = computed(() => session.current?.slot ?? null)
const place = computed(() => (slot.value === null ? null : session.layout.get(slot.value)))
const song = computed(() => session.songs.songs.find((s) => s.id === place.value?.song))
const target = computed(() => {
  void session.rev
  return session.working ? pedalTarget(session.working) : null
})
const label = (s: number): string => `${slotLabel(s)} ${getName(session.recordAt(s))}`
/** Offer the way back while the target itself leads elsewhere. */
const canReturn = computed(() => {
  void session.rev
  const t = target.value
  return (
    t !== null &&
    t !== slot.value &&
    !session.layout.get(t)?.song &&
    pedalTarget(session.recordAt(t)) !== slot.value
  )
})
const loops = computed(() => {
  void session.rev
  const t = target.value
  return t !== null && t !== slot.value && pedalTarget(session.recordAt(t)) === slot.value
})

function choose(): void {
  const from = slot.value
  if (from === null) return
  ui.pickSetup = (picked) => session.setPedal(from, picked)
  ui.dialog = 'quickOpen'
}
</script>

<template>
  <div v-if="session.stored" class="pedal-target">
    <span v-if="slot === null" class="muted small">Put the setup into a slot first</span>
    <span v-else-if="song" class="muted small">Set by the song “{{ song.name }}”</span>
    <template v-else>
      <button
        class="btn small"
        title="Where the foot switch goes from this setup"
        :disabled="session.writing"
        @click="choose"
      >
        {{ target === null ? 'Next slot' : label(target) }}
      </button>
      <button
        v-if="target !== null"
        class="icon-btn"
        title="Back to the next slot"
        :disabled="session.writing"
        @click="session.setPedal(slot, null)"
      >
        ✕
      </button>
      <button
        v-if="canReturn"
        class="btn small"
        title="Let the pedal come back here from there, so the two setups form a loop"
        :disabled="session.writing"
        @click="session.setPedal(target!, slot)"
      >
        …and back
      </button>
      <span v-if="loops" class="muted small" title="The pedal goes back and forth">⇄ loop</span>
    </template>
    <RemoteControl v-if="slot !== null && !song" :start="slot" />
  </div>
</template>
