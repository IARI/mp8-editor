<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useMidiStatus, useLibraryDir } from '../queries'
import { useSession } from '../stores/session'

const status = useMidiStatus()
const session = useSession()
const { data: libraryDir } = useLibraryDir()

const activity = ref(false)
let activityTimer: ReturnType<typeof setTimeout> | undefined
let off: (() => void) | undefined
onMounted(() => {
  off = window.mp8.midi.onActivity(() => {
    activity.value = true
    clearTimeout(activityTimer)
    activityTimer = setTimeout(() => (activity.value = false), 120)
  })
})
onUnmounted(() => off?.())

const showPorts = ref(false)
const inSel = ref<string>('')
const outSel = ref<string>('')
function openPorts(): void {
  inSel.value = status.value.input ?? ''
  outSel.value = status.value.output ?? ''
  showPorts.value = !showPorts.value
}
async function applyPorts(): Promise<void> {
  await window.mp8.midi.select(inSel.value || null, outSel.value || null)
  showPorts.value = false
}

const connectionLabel = computed(() => {
  const s = status.value
  if (s.connected) return `MP8 connected · ${s.input}`
  if (s.input || s.output) return 'MP8 partly connected'
  return 'MP8 not found'
})
</script>

<template>
  <header class="topbar">
    <div class="brand">
      <span class="logo">MP8</span>
      <span class="brand-sub">Setup Editor</span>
    </div>

    <div class="topbar-center">
      <button
        class="pill"
        :class="{ ok: status.connected, bad: !status.connected }"
        title="Choose MIDI ports"
        @click="openPorts"
      >
        <span class="led" :class="{ on: activity }" />
        {{ connectionLabel }}
      </button>
      <span v-if="status.error" class="error">{{ status.error }}</span>

      <div v-if="showPorts" class="popover">
        <label>
          MIDI in
          <select v-model="inSel">
            <option value="">Auto (USB-MIDI)</option>
            <option v-for="p in status.inputs" :key="p" :value="p">{{ p }}</option>
          </select>
        </label>
        <label>
          MIDI out
          <select v-model="outSel">
            <option value="">Auto (USB-MIDI)</option>
            <option v-for="p in status.outputs" :key="p" :value="p">{{ p }}</option>
          </select>
        </label>
        <button class="btn primary" @click="applyPorts">Apply</button>
      </div>
    </div>

    <div class="topbar-right">
      <label class="toggle" title="Send every change to the MP8 immediately">
        <input v-model="session.live" type="checkbox" />
        <span>Live</span>
      </label>
      <button
        class="btn primary"
        :disabled="!session.working || !status.output || session.sending"
        title="Load this setup into the MP8's edit buffer (does not overwrite a stored setup)"
        @click="session.sendNow()"
      >
        Send to MP8
      </button>
      <span class="muted small" :title="libraryDir ?? ''">
        <template v-if="session.sendError"
          ><span class="error">{{ session.sendError }}</span></template
        >
        <template v-else-if="session.lastSent">
          sent {{ new Date(session.lastSent).toLocaleTimeString() }}
        </template>
      </span>
    </div>
  </header>
</template>
