<script setup lang="ts">
import { computed, ref } from 'vue'
import { GLOBAL_SECTION, SECTIONS, readField } from '@shared/mp8/layout'
import { buildCurrentDump, diffOffsets, slotLabel } from '@shared/mp8/sysex'
import KeyboardMap from './KeyboardMap.vue'
import SectionCard from './SectionCard.vue'
import HexView from './HexView.vue'
import { useSession } from '../stores/session'
import { useSaveDump } from '../queries'

const session = useSession()
const { mutate: saveDump, isLoading: saving, data: savedEntry } = useSaveDump()
const tab = ref<'zones' | 'bytes'>('zones')

const changes = computed(() => {
  void session.rev
  return session.working && session.reference
    ? diffOffsets(session.reference, session.working).length
    : 0
})

const internal = SECTIONS.filter((s) => s.kind === 'internal')
const external = SECTIONS.filter((s) => s.kind === 'external')

const selField = GLOBAL_SECTION.fields.find((f) => f.key === 'selectedZone')!
const selectedZone = computed(() => {
  void session.rev
  return session.working ? readField(session.working, GLOBAL_SECTION, selField) : 0
})
function onSelectedZone(e: Event): void {
  session.setField(GLOBAL_SECTION, selField, Number((e.target as HTMLSelectElement).value))
}

function onName(e: Event): void {
  session.setName((e.target as HTMLInputElement).value)
}

function snapshot(): void {
  if (!session.working) return
  saveDump({ name: `Edited_${session.workingName}`, bytes: buildCurrentDump(session.working) })
}
</script>

<template>
  <div class="editor">
    <div class="editor-head">
      <div class="title-block">
        <input
          class="name-input"
          :value="session.workingName"
          maxlength="14"
          spellcheck="false"
          title="Setup name (14 characters)"
          @change="onName"
        />
        <div class="muted small">
          {{ session.originLabel }}
          <template v-if="session.referenceIndex !== null">
            · compared with stored <b>{{ slotLabel(session.referenceIndex) }}</b>
            <template v-if="changes"> · {{ changes }} bytes differ</template>
            <template v-else> · identical</template>
          </template>
          <template v-else> · no stored setup with this name to compare with</template>
        </div>
      </div>
      <div class="head-actions">
        <label class="muted small sel-zone" :title="selField.hint">
          Selected zone
          <select :value="selectedZone" @change="onSelectedZone">
            <option v-for="z in 4" :key="z" :value="z - 1">Zone {{ z }}</option>
          </select>
        </label>
        <button
          class="btn"
          :disabled="!changes"
          title="Discard all edits and go back to the stored version"
          @click="session.revertToReference()"
        >
          Revert to stored
        </button>
        <button
          class="btn"
          :disabled="saving"
          title="Save this version as a .syx file in the capture library"
          @click="snapshot"
        >
          Save snapshot
        </button>
      </div>
    </div>

    <div class="store-hint">
      <b>To keep your edits on the MP8:</b> send them, then press <b>STORE</b> on the MP8 and
      choose
      <b>{{ session.referenceIndex !== null ? slotLabel(session.referenceIndex) : 'a slot' }}</b
      >. Sending only changes the edit buffer; switching setups or powering off discards it.
      <span v-if="savedEntry" class="muted"> · Snapshot saved as {{ savedEntry.file }}</span>
    </div>

    <KeyboardMap />

    <nav class="tabs">
      <button :class="{ active: tab === 'zones' }" @click="tab = 'zones'">Zones</button>
      <button :class="{ active: tab === 'bytes' }" @click="tab = 'bytes'">Raw bytes</button>
    </nav>

    <div v-if="tab === 'zones'" class="zones">
      <div class="zone-col">
        <h3 class="col-title">Internal sounds</h3>
        <SectionCard v-for="s in internal" :key="s.id" :section="s" />
      </div>
      <div class="zone-col">
        <h3 class="col-title">MIDI out</h3>
        <SectionCard v-for="s in external" :key="s.id" :section="s" />
      </div>
    </div>
    <HexView v-else />
  </div>
</template>
