<script setup lang="ts">
import { computed } from 'vue'
import { getName, slotLabel } from '@shared/mp8/sysex'
import { GLOBAL_SECTION, field, formatValue, readField } from '@shared/mp8/layout'
import { pedalRole, pedalTarget } from '@shared/mp8/pedal'
import { useFirmware } from '../stores/firmware'
import { useSession } from '../stores/session'
import { useUi } from '../stores/ui'
import RemoteControl from './RemoteControl.vue'

/** Chooses what the foot switch does in the open setup. */
const firmware = useFirmware()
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

const role = computed(() => {
  void session.rev
  return session.working ? pedalRole(session.working) : null
})
const choice = computed(() => {
  if (role.value === null) return 'system'
  if (role.value === 'own') return 'own'
  return role.value === slot.value! + 1 ? 'next' : 'other'
})
const outdated = computed(
  () => firmware.status.mp8?.mode === 'running' && !firmware.status.mp8.pedalRoles
)
const text = (key: string): string => {
  void session.rev
  const f = field(GLOBAL_SECTION, key)
  return formatValue(f, readField(session.working!, GLOBAL_SECTION, f))
}
/** What it does when it doesn't change the setup. */
const ownFunction = computed(() => {
  const f = field(GLOBAL_SECTION, 'footCc')
  const isButton = readField(session.working!, GLOBAL_SECTION, f) === 120
  return isButton ? `SW button (${text('fnSwType')})` : `sends CC ${text('footCc')}`
})

function choose(select: HTMLSelectElement): void {
  const from = slot.value
  const picked = select.value
  // Shows what is set, also if the dialog is cancelled.
  select.value = choice.value
  if (from === null) return
  if (picked === 'pick') {
    ui.pickSetup = (to) => session.setPedal(from, to)
    ui.dialog = 'quickOpen'
  } else if (picked === 'system') session.setPedal(from, null)
  else if (picked === 'own') session.setPedal(from, 'own')
  else if (picked === 'next') session.setPedal(from, from + 1)
}
</script>

<template>
  <div v-if="session.stored" class="pedal-target">
    <span v-if="slot === null" class="muted small">Put the setup into a slot first</span>
    <span v-else-if="song" class="muted small">Set by the song “{{ song.name }}”</span>
    <template v-else>
      <select
        :value="choice"
        title="What the foot switch does in this setup"
        aria-label="Foot switch"
        :disabled="session.writing"
        @change="choose($event.target as HTMLSelectElement)"
      >
        <option value="system">As in SYSTEM</option>
        <option v-if="slot < 255" value="next">Next slot: {{ label(slot + 1) }}</option>
        <option v-if="choice === 'other'" value="other">Goes to {{ label(target!) }}</option>
        <option value="pick">Another setup…</option>
        <option value="own">Normal function</option>
      </select>
      <span v-if="choice === 'own' && outdated" class="error small">
        Needs the firmware V2.15 Editor 7 or later
      </span>
      <span v-else-if="choice === 'own'" class="muted small">{{ ownFunction }}</span>
      <span v-else-if="choice === 'system'" class="muted small">
        Setup+: to the next slot. Else: {{ ownFunction }}
      </span>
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
