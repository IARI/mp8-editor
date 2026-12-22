<script setup lang="ts">
import { computed } from 'vue'
import { buildCurrentDump, slotLabel } from '@shared/mp8/sysex'
import KeyboardMap from './KeyboardMap.vue'
import ZoneMatrix from './ZoneMatrix.vue'
import SetupPanel from './SetupPanel.vue'
import HexView from './HexView.vue'
import { useSession } from '../stores/session'
import { useUi } from '../stores/ui'
import { useSaveDump } from '../queries'

const session = useSession()
const ui = useUi()
const { mutate: saveDump, isLoading: saving, data: savedEntry } = useSaveDump()

const doc = computed(() => session.current!)
const nameLen = computed(() => session.workingName.length)
const nameChanged = computed(() => session.changes.some((c) => c.label === 'Name'))

function onName(e: Event): void {
  session.setName((e.target as HTMLInputElement).value)
}
function onAssign(e: Event): void {
  const v = (e.target as HTMLSelectElement).value
  if (v !== '') session.assignToSlot(doc.value.key, Number(v))
}

function snapshot(): void {
  if (!session.working) return
  saveDump({ name: `SNAPSHOT_${session.workingName}`, bytes: buildCurrentDump(session.working) })
}
</script>

<template>
  <div class="editor">
    <div class="editor-head">
      <div class="title-block">
        <span v-if="doc.slot !== null" class="slot-badge">{{ slotLabel(doc.slot) }}</span>
        <span
          v-else
          class="slot-badge capture"
          title="Received from the MP8; no stored setup has this name"
          >capture</span
        >
        <div class="name-wrap" :class="{ changed: nameChanged }">
          <input
            class="name-input"
            :value="session.workingName"
            maxlength="14"
            spellcheck="false"
            title="Setup name (14 characters, plain ASCII)"
            @change="onName"
          />
          <span class="name-count">{{ nameLen }}/14</span>
        </div>
        <span v-if="session.changes.length" class="badge"
          >{{ session.changes.length }} changed</span
        >
        <span v-else class="muted small">matches the stored setup</span>
      </div>

      <div class="head-actions">
        <label v-if="doc.slot === null && session.stored" class="small muted">
          Put into slot
          <select @change="onAssign">
            <option value="">choose…</option>
            <option v-for="(n, i) in session.storedNames" :key="i" :value="i">
              {{ slotLabel(i) }} {{ n }}
            </option>
          </select>
        </label>
        <label class="toggle small" title="Show only rows with changes">
          <input v-model="ui.diffOnly" type="checkbox" />
          <span>Changes only</span>
        </label>
        <div class="seg">
          <button :class="{ active: ui.tab === 'matrix' }" @click="ui.tab = 'matrix'">Zones</button>
          <button :class="{ active: ui.tab === 'bytes' }" @click="ui.tab = 'bytes'">
            Raw bytes
          </button>
        </div>
        <button
          class="btn"
          :disabled="saving"
          title="Save this version as a .syx file in the history"
          @click="snapshot"
        >
          Save snapshot
        </button>
      </div>
    </div>
    <div v-if="savedEntry" class="muted small saved-note">
      Snapshot saved as {{ savedEntry.file }}
    </div>

    <div class="keymap-sticky">
      <KeyboardMap />
    </div>

    <template v-if="ui.tab === 'matrix'">
      <ZoneMatrix />
      <SetupPanel />
    </template>
    <HexView v-else />
  </div>
</template>
