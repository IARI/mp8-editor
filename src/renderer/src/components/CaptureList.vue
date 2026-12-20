<script setup lang="ts">
import { computed, ref } from 'vue'
import { useLibraryList } from '../queries'
import { useSession } from '../stores/session'

const session = useSession()
const { data, isPending } = useLibraryList()
const expanded = ref(false)

const entries = computed(() => data.value ?? [])
const visible = computed(() => (expanded.value ? entries.value : entries.value.slice(0, 4)))

const reveal = (file: string) => window.mp8.library.reveal(file)

function isActive(file: string): boolean {
  return (
    file === session.libraryFile ||
    (session.origin?.kind === 'capture' && session.origin.file === file)
  )
}
</script>

<template>
  <section class="panel captures">
    <div class="panel-head">
      <h3>Captures</h3>
      <span class="muted small">{{ entries.length }} saved</span>
    </div>
    <p v-if="isPending" class="muted small">Loading…</p>
    <p v-else-if="!entries.length" class="muted small">
      Nothing captured yet. Dumps from the MP8 appear here automatically.
    </p>
    <ul>
      <li v-for="e in visible" :key="e.file">
        <button class="capture" :class="{ active: isActive(e.file) }" @click="session.loadFile(e)">
          <span class="tag" :class="e.kind">{{ e.kind === 'all' ? 'ALL' : 'CUR' }}</span>
          <span class="capture-name">{{ e.kind === 'all' ? 'All 256 setups' : e.name }}</span>
          <span class="muted small">{{
            new Date(e.mtime).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })
          }}</span>
        </button>
        <button class="icon-btn" title="Show file" @click="reveal(e.file)">
          ⧉
        </button>
      </li>
    </ul>
    <button v-if="entries.length > 4" class="link small" @click="expanded = !expanded">
      {{ expanded ? 'Show fewer' : `Show all ${entries.length}` }}
    </button>
  </section>
</template>
