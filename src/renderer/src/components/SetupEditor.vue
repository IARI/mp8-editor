<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { buildCurrentDump, slotLabel } from '@shared/mp8/sysex'
import KeyboardMap from './KeyboardMap.vue'
import ZoneMatrix from './ZoneMatrix.vue'
import SetupPanel from './SetupPanel.vue'
import HexView from './HexView.vue'
import { useSession } from '../stores/session'
import { useUi } from '../stores/ui'
import { errorText, useSaveDump } from '../queries'

const session = useSession()
const ui = useUi()
const { mutate: saveDump, isLoading: saving, data: savedEntry } = useSaveDump()

const doc = computed(() => session.current!)
const nameLen = computed(() => (session.linked?.name ?? session.workingName).length)
/** Songs the linked setup is used in, with the slots each of them takes. */
const usedIn = computed(() => {
  const link = session.linked
  if (!link) return []
  return session.songs.songs
    .filter((s) => s.steps.includes(link.id))
    .map((s) => ({
      id: s.id,
      name: s.name,
      slots: link.slots.filter((slot) => session.layout.get(slot)?.song === s.id)
    }))
})
const nameChanged = computed(() => session.changes.some((c) => c.label === 'Name'))

function onName(e: Event): void {
  session.setName((e.target as HTMLInputElement).value)
}
function onAssign(e: Event): void {
  const v = (e.target as HTMLSelectElement).value
  if (v !== '') session.assignToSlot(doc.value.key, Number(v))
}

/** Fetches what the MP8 has stored in this setup's slots. Edits made here stay. */
const readResult = ref<{ text: string; ok: boolean } | null>(null)
watch(
  () => session.currentKey,
  () => (readResult.value = null)
)
async function readSetup(): Promise<void> {
  const slots = session.linked?.slots ?? [doc.value.slot!]
  readResult.value = null
  try {
    const changed = await session.readSlots(slots)
    readResult.value = {
      ok: true,
      text: changed.length
        ? `Changed on the MP8, now updated here: ${changed.map(slotLabel).join(', ')}`
        : 'The MP8 holds what this editor last knew.'
    }
  } catch (e) {
    readResult.value = { ok: false, text: errorText(e) }
  }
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
            :value="session.linked?.name ?? session.workingName"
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
        <span v-else class="muted small">{{
          session.linked ? 'no changes' : 'matches the stored setup'
        }}</span>
      </div>

      <div class="head-actions">
        <label v-if="doc.slot === null && session.stored" class="small muted">
          Put into slot
          <select @change="onAssign">
            <option value="">choose…</option>
            <option v-for="s in session.setupList" :key="s.slot" :value="s.slot">
              {{ slotLabel(s.slot) }} {{ s.name }}
            </option>
          </select>
        </label>
        <label
          v-if="ui.tab === 'matrix'"
          class="toggle small"
          title="Show the settings of zones and zone parts that are switched off, dimmed"
        >
          <input v-model="ui.showOff" type="checkbox" />
          <span>Show what is off</span>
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
          v-if="doc.slot !== null"
          class="btn"
          :disabled="session.reading || session.writing"
          title="Check what the MP8 has stored for this setup. Your edits here stay. Needs the MP8 Editor firmware."
          @click="readSetup"
        >
          {{ session.reading ? 'Reading…' : 'Read from MP8' }}
        </button>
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
    <div v-if="session.linked" class="linked-note">
      <b
        >One setup in {{ session.linked.slots.length }}
        {{ session.linked.slots.length === 1 ? 'slot' : 'slots' }}</b
      >
      ({{ session.linked.slots.map(slotLabel).join(', ') }}). Edits here change every copy.
      <template v-if="!ui.songId">
        <button v-for="s in usedIn" :key="s.id" class="link" @click="ui.songId = s.id">
          <span class="foot" aria-hidden="true">👣</span> {{ s.name }}
        </button>
      </template>
    </div>
    <div v-if="readResult" class="small saved-note" :class="readResult.ok ? 'muted' : 'error'">
      {{ readResult.text }}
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
