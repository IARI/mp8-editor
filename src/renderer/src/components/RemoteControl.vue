<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Mp8Panel, RemoteAction } from '@shared/api'
import { slotLabel } from '@shared/mp8/sysex'
import { useFirmware } from '../stores/firmware'
import { useFollow } from '../stores/follow'
import { useSession } from '../stores/session'
import { errorText } from '../queries'

/** Tries out pedal steps on the MP8 from here. Only with firmware that allows it. */
const props = defineProps<{ start: number }>()
const firmware = useFirmware()
const session = useSession()
const follow = useFollow()

const available = computed(() => !!firmware.status.mp8?.remote)
const busy = ref(false)
const now = ref<Mp8Panel | null>(null)
const error = ref('')
/** Without firmware for it, the MP8 only steps through what it has stored. */
const unwritten = computed(() => session.pending.length > 0 && !firmware.status.mp8?.reports)

async function run(action: RemoteAction): Promise<void> {
  busy.value = true
  error.value = ''
  try {
    now.value = await window.mp8.midi.remote(action)
    follow.onRemote(now.value)
  } catch (e) {
    now.value = null
    error.value = errorText(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div v-if="available" class="remote-control">
    <span class="muted small">Try on the MP8:</span>
    <button
      class="btn small"
      title="Go to this setup on the MP8. Unsaved changes on its panel are lost"
      :disabled="busy || session.writing"
      @click="run({ do: 'choose', slot: props.start })"
    >
      {{ slotLabel(props.start) }}
    </button>
    <button
      class="btn small"
      title="Like holding the pedal for a second: back one part"
      :disabled="busy || session.writing"
      @click="run({ do: 'pedal', press: 'hold' })"
    >
      ‹ Hold pedal
    </button>
    <button
      class="btn small"
      title="Like pressing the pedal once"
      :disabled="busy || session.writing"
      @click="run({ do: 'pedal', press: 'tap' })"
    >
      Press pedal ›
    </button>
    <span v-if="error" class="error small" role="alert">{{ error }}</span>
    <span v-else-if="now" class="small" role="status">
      now <b class="mono">{{ slotLabel(now.slot) }}</b> {{ now.name }}
      <span v-if="!now.pedalSteps" class="muted">
        (SYSTEM → Foot SW is not on Setup+, so the pedal does something else)
      </span>
    </span>
    <span v-if="unwritten" class="muted small"
      >The pedal leads to the stored setups, without your unwritten changes.</span
    >
  </div>
</template>
