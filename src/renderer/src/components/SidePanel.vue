<script setup lang="ts">
import { computed } from 'vue'
import { slotLabel, getName } from '@shared/mp8/sysex'
import { useFollow } from '../stores/follow'
import { useSession } from '../stores/session'
import { useUi } from '../stores/ui'
import { zoneColor } from '../zoneColors'

const session = useSession()
const follow = useFollow()
const ui = useUi()

const history = computed(() => [...session.undoStack].reverse().slice(0, 40))
const redo = computed(() => [...session.redoStack].reverse())
const ago = (t: number): string => {
  const s = Math.round((Date.now() - t) / 1000)
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.round(s / 60)}m` : `${Math.round(s / 3600)}h`
}
function open(slot: number): void {
  ui.songId = null
  follow.openSlot(slot)
}
function showByte(o: number): void {
  ui.focusByte = o
  ui.tab = 'bytes'
}
</script>

<template>
  <aside class="sidepanel">
    <section class="panel">
      <div class="panel-head">
        <h3>Changes</h3>
        <span class="muted small">
          <template v-if="session.referenceIndex !== null"
            >vs stored {{ slotLabel(session.referenceIndex) }}</template
          >
          <template v-else>no stored setup to compare</template>
        </span>
      </div>
      <p v-if="!session.changes.length" class="muted small">No changes.</p>
      <ul class="changes">
        <li v-for="c in session.changes" :key="c.offsets[0]">
          <span
            class="zone-dot"
            :style="{ background: c.zone > 0 ? zoneColor(c.zone) : 'var(--muted)' }"
          />
          <span class="c-label">
            <button v-if="c.zone === -1" class="link" @click="showByte(c.offsets[0])">
              {{ c.label }}
            </button>
            <template v-else>{{ c.label }}</template>
          </span>
          <span class="c-vals"
            ><s>{{ c.from }}</s> → <b>{{ c.to }}</b></span
          >
          <button
            class="icon-btn"
            title="Revert this change"
            @click="session.revertOffsets(c.offsets, `Revert ${c.label}`)"
          >
            ↺
          </button>
        </li>
      </ul>
      <div v-if="session.changes.length" class="row-actions">
        <button class="btn small" @click="session.revertAll()">Revert all</button>
        <button
          class="btn small"
          :disabled="session.current?.slot === null"
          title="Apply these changes to other setups (e.g. Afrika → Afrika Solo), keeping their own differences"
          @click="ui.dialog = 'merge'"
        >
          Apply to other setups…
        </button>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <h3>Not yet on the MP8</h3>
        <span class="muted small">{{ session.pending.length }}</span>
      </div>
      <p v-if="!session.pending.length" class="muted small">Everything is on the MP8.</p>
      <ul class="pending">
        <li
          v-for="d in session.pending"
          :key="d.key"
          :class="{ active: d.key === session.currentKey }"
        >
          <button class="link" @click="open(d.slot!)">
            <b>{{ slotLabel(d.slot!) }}</b> {{ getName(d.record) }}
          </button>
          <span
            v-if="session.conflicted.includes(d)"
            class="badge warn"
            title="This slot also changed on the MP8 since you started editing"
            >MP8 changed</span
          >
          <span
            v-if="session.layout.has(d.slot!)"
            class="muted small"
            title="Kept up to date by a pedal song. Use Undo, or change the song."
            ><span class="foot" aria-hidden="true">👣</span></span
          >
          <button
            v-else
            class="icon-btn"
            title="Discard these changes"
            @click="session.discardDoc(d.key)"
          >
            ✕
          </button>
        </li>
      </ul>
      <button
        v-if="session.pending.length"
        class="btn primary small wide"
        :disabled="session.writing"
        @click="ui.dialog = 'write'"
      >
        Write to MP8…
      </button>
    </section>

    <section class="panel grow">
      <div class="panel-head">
        <h3>Edit history</h3>
        <span class="muted small">Ctrl+Z / Ctrl+Y</span>
      </div>
      <ul class="history">
        <li v-for="c in redo" :key="`r${c.id}`" class="undone" title="Undone, Ctrl+Y redoes it">
          {{ c.label }}
        </li>
        <li v-for="(c, i) in history" :key="c.id" :class="{ top: i === 0 }">
          <span>{{ c.label }}</span>
          <span class="muted small">{{ ago(c.time) }}</span>
        </li>
        <li v-if="!history.length && !redo.length" class="muted small">Edits show up here.</li>
      </ul>
    </section>
  </aside>
</template>
