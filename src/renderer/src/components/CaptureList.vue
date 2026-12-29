<script setup lang="ts">
import { computed, ref } from 'vue'
import { useLibraryList } from '../queries'
import type { LibraryEntry } from '@shared/api'
import { useSession } from '../stores/session'
import { useUi } from '../stores/ui'

const session = useSession()
const ui = useUi()
const { data, isPending } = useLibraryList()
const expanded = ref(false)
const showApp = ref(true)

const entries = computed(() =>
  (data.value ?? []).filter((e) => showApp.value || e.source === 'mp8')
)
const visible = computed(() => (expanded.value ? entries.value : entries.value.slice(0, 6)))

function load(e: LibraryEntry): void {
  if (e.kind === 'current') ui.songId = null
  session.loadEntry(e)
}
const reveal = (file: string) => window.mp8.library.reveal(file)
function when(t: number): string {
  const d = new Date(t)
  const today = d.toDateString() === new Date().toDateString()
  return today
    ? d.toLocaleTimeString(undefined, { timeStyle: 'short' })
    : d.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })
}
const tag = (kind: string) => (kind === 'all' ? 'ALL' : kind === 'sounds' ? 'SND' : 'CUR')
function title(e: { file: string; kind: string; name?: string; source: string }): string {
  if (e.kind === 'all' && e.file.includes('_READ_')) return 'Updated from the MP8 (single setups)'
  if (e.kind === 'all') return e.source === 'app' ? 'Written to MP8 (all 256)' : 'All 256 setups'
  if (e.kind === 'sounds') return 'All 256 sounds'
  return e.name ?? ''
}
</script>

<template>
  <section class="panel captures">
    <div class="panel-head">
      <h3>History</h3>
      <label class="toggle small" title="Include files this app wrote (snapshots, writes)">
        <input v-model="showApp" type="checkbox" />
        <span>app files</span>
      </label>
    </div>
    <p v-if="isPending" class="muted small">Loading…</p>
    <p v-else-if="!entries.length" class="muted small">
      Nothing yet. Dumps from the MP8 are saved here automatically.
    </p>
    <ul>
      <li v-for="e in visible" :key="e.file">
        <button
          class="capture"
          :class="{ active: e.file === session.baseEntry?.file, app: e.source === 'app' }"
          :disabled="e.kind === 'sounds'"
          :title="
            e.kind === 'all'
              ? 'Use as the stored setups'
              : e.kind === 'current'
                ? 'Open this setup'
                : 'Sound dumps are kept as backup'
          "
          @click="load(e)"
        >
          <span class="tag" :class="e.kind">{{ tag(e.kind) }}</span>
          <span class="capture-name">{{ title(e) }}</span>
          <span class="capture-meta muted small">
            {{ when(e.mtime) }} · {{ e.source === 'app' ? 'written by app' : 'from MP8' }}
          </span>
        </button>
        <button class="icon-btn" title="Show file" @click="reveal(e.file)">⧉</button>
      </li>
    </ul>
    <button v-if="entries.length > 6" class="link small" @click="expanded = !expanded">
      {{ expanded ? 'Show fewer' : `Show all ${entries.length}` }}
    </button>
  </section>
</template>
