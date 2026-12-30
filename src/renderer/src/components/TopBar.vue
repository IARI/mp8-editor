<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useMidiStatus } from '../queries'
import { useFirmware } from '../stores/firmware'
import FollowToggles from './FollowToggles.vue'
import { useSession } from '../stores/session'
import { useTransfer } from '../stores/transfer'
import { useUi } from '../stores/ui'

const status = useMidiStatus()
const session = useSession()
const transfer = useTransfer()
const ui = useUi()
const firmware = useFirmware()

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

function openFirmware(): void {
  showPorts.value = false
  ui.dialog = 'firmware'
}

const connectionLabel = computed(() => {
  const s = status.value
  if (firmware.active) return 'Updating the MP8'
  if (s.connected) return 'MP8 connected'
  if (s.input || s.output) return 'MP8 partly connected'
  return 'MP8 not found'
})

const busy = computed(() => session.writing || !!transfer.send)
const bar = computed(() => firmware.bar ?? transfer.bar)
const undoLabel = computed(() => session.undoStack.at(-1)?.label)
const redoLabel = computed(() => session.redoStack.at(-1)?.label)

const flashVisible = ref(false)
let flashTimer: ReturnType<typeof setTimeout> | undefined
const flash = computed(() => transfer.flash)
watch(flash, (f) => {
  if (!f) return
  flashVisible.value = true
  clearTimeout(flashTimer)
  flashTimer = setTimeout(() => (flashVisible.value = false), 3500)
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
        :title="`In: ${status.input ?? '—'} · Out: ${status.output ?? '—'}. Click for ports and firmware.`"
        @click="openPorts"
      >
        <span class="led" :class="{ on: activity }" />
        {{ connectionLabel }}
      </button>
      <span
        v-if="session.bufferState"
        class="buffer"
        :class="{ sync: session.bufferState.inSync }"
        title="What the MP8's edit buffer holds (the sound you hear)"
      >
        MP8 plays: <b>{{ session.bufferState.name }}</b>
        <template v-if="session.bufferState.inSync"> · in sync</template>
        <template v-else-if="session.bufferState.stored">
          · as stored, without your changes</template
        >
        <template v-else> · not sent yet</template>
      </span>
      <span v-if="status.error" class="error small">{{ status.error }}</span>
      <span v-if="session.sendError" class="error small">{{ session.sendError }}</span>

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
        <button class="btn" @click="openFirmware">MP8 firmware…</button>
      </div>
    </div>

    <div class="topbar-right">
      <button
        class="icon-btn big"
        :disabled="!session.undoStack.length"
        :title="undoLabel ? `Undo: ${undoLabel} (Ctrl+Z)` : 'Nothing to undo'"
        @click="session.undo()"
      >
        ↶
      </button>
      <button
        class="icon-btn big"
        :disabled="!session.redoStack.length"
        :title="redoLabel ? `Redo: ${redoLabel} (Ctrl+Y)` : 'Nothing to redo'"
        @click="session.redo()"
      >
        ↷
      </button>
      <span class="divider" />
      <button
        class="btn"
        :disabled="busy"
        title="Get setups from the MP8"
        @click="ui.dialog = 'receive'"
      >
        Receive…
      </button>
      <FollowToggles />
      <label
        class="toggle"
        title="Send every change to the MP8's edit buffer while you edit. Opening a setup is up to the arrows between Editor and MP8."
      >
        <input v-model="session.live" type="checkbox" />
        <span>Live</span>
      </label>
      <button
        class="btn"
        :disabled="!session.working || !status.output || busy"
        title="Load this setup into the MP8's edit buffer (does not store it)"
        @click="session.sendNow()"
      >
        Send
      </button>
      <button
        class="btn primary"
        :disabled="!session.pending.length || busy"
        title="Store the changed setups in their slots on the MP8 (Ctrl+S; Ctrl+Shift+S does it without asking)"
        @click="ui.dialog = 'write'"
      >
        {{
          session.pending.length
            ? `Write ${session.pending.length} ${session.pending.length === 1 ? 'slot' : 'slots'} to MP8…`
            : 'Write to MP8…'
        }}
      </button>
    </div>

    <div class="progress" :class="bar?.tone">
      <div
        v-if="bar"
        class="progress-fill"
        :class="{ indeterminate: bar.fraction === null }"
        :style="bar.fraction !== null ? { width: bar.fraction * 100 + '%' } : {}"
      />
    </div>
    <div v-if="bar" class="progress-text">
      {{ bar.text }}
      <button v-if="firmware.active" class="link small" @click="openFirmware">details</button>
      <button v-else-if="transfer.expecting" class="link small" @click="transfer.cancelExpect()">
        cancel
      </button>
    </div>
    <div v-else-if="flashVisible && flash" class="progress-text" :class="flash.ok ? 'ok' : 'error'">
      {{ flash.label }}
    </div>
  </header>
</template>
