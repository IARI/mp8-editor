<script setup lang="ts">
import { onMounted, onUnmounted, watch } from 'vue'
import { useQueryCache } from '@pinia/colada'
import TopBar from './components/TopBar.vue'
import CaptureList from './components/CaptureList.vue'
import SlotGrid from './components/SlotGrid.vue'
import SetupEditor from './components/SetupEditor.vue'
import { keys, useLibraryList } from './queries'
import { useSession } from './stores/session'

const session = useSession()
const cache = useQueryCache()
const { data: library } = useLibraryList()

// On first load: newest Dump All becomes the stored library; newest Dump Current is opened.
const stopInit = watch(library, async (entries) => {
  if (!entries) return
  stopInit()
  const all = entries.find((e) => e.kind === 'all')
  const current = entries.find((e) => e.kind === 'current')
  if (all) await session.loadFile(all)
  if (current) await session.loadFile(current)
  else if (all && session.stored) session.openSlot(0)
})

let offDump: (() => void) | undefined
onMounted(() => {
  offDump = window.mp8.midi.onDump(async ({ entry }) => {
    cache.invalidateQueries({ key: keys.library })
    await session.loadFile(entry)
  })
})
onUnmounted(() => offDump?.())
</script>

<template>
  <div class="app">
    <TopBar />
    <aside class="sidebar">
      <CaptureList />
      <SlotGrid />
    </aside>
    <main class="main">
      <SetupEditor v-if="session.working" />
      <div v-else class="empty">
        <h2>No setup loaded yet</h2>
        <p>
          On the MP8, press <b>SYSTEM</b> → <b>Dump</b> and choose <b>Dump All</b> (backs up all 256
          setups, about 40&nbsp;s) or <b>Dump Current</b> (the setup you are playing). Every dump is
          saved automatically.
        </p>
      </div>
    </main>
  </div>
</template>
