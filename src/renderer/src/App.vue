<script setup lang="ts">
import { onMounted, onUnmounted, watch } from 'vue'
import { useQueryCache } from '@pinia/colada'
import TopBar from './components/TopBar.vue'
import CaptureList from './components/CaptureList.vue'
import SongList from './components/SongList.vue'
import SongEditor from './components/SongEditor.vue'
import Mp8Edits from './components/Mp8Edits.vue'
import SlotGrid from './components/SlotGrid.vue'
import SetupEditor from './components/SetupEditor.vue'
import SidePanel from './components/SidePanel.vue'
import WriteDialog from './components/WriteDialog.vue'
import MergeDialog from './components/MergeDialog.vue'
import QuickOpen from './components/QuickOpen.vue'
import ReceiveDialog from './components/ReceiveDialog.vue'
import FirmwareDialog from './components/FirmwareDialog.vue'
import { keys, useLibraryList } from './queries'
import { useFirmware } from './stores/firmware'
import { useFollow } from './stores/follow'
import { useNotes } from './stores/notes'
import { useSession } from './stores/session'
import { useSongs } from './stores/songs'
import { useTransfer } from './stores/transfer'
import { useUi } from './stores/ui'
import { useAgentCommands } from './agent'
import { requestWrite } from './requestWrite'

const session = useSession()
const songs = useSongs()
const transfer = useTransfer()
const ui = useUi()
const firmware = useFirmware()
const follow = useFollow()
const notes = useNotes()
const runAgentCommand = useAgentCommands()
const cache = useQueryCache()
const { data: library } = useLibraryList()

const CURRENT_KEY = 'mp8.current'

session.restoreDrafts()
transfer.bind()

// First load: the newest Dump All is the stored state; reopen what was open last time.
const stopInit = watch(library, async (entries) => {
  if (!entries) return
  stopInit()
  const all = entries.find((e) => e.kind === 'all')
  await session.loadSongs()
  if (all) await session.loadBase(all)
  const last = localStorage.getItem(CURRENT_KEY)
  if (last && session.docs.has(last)) session.openDoc(last)
  else if (last?.startsWith('slot:') && session.stored) session.openSlot(Number(last.slice(5)))
  else if (session.stored) session.openSlot(0)
})
watch(
  () => session.currentKey,
  (k) => k && localStorage.setItem(CURRENT_KEY, k)
)

// The MP8 needs attention after a firmware transfer, also if the dialog was closed meanwhile.
watch(
  () => firmware.job?.phase,
  (phase) => {
    if (phase === 'done' || phase === 'error') ui.dialog = 'firmware'
  }
)

const offs: (() => void)[] = []
onMounted(() => {
  offs.push(
    window.mp8.agent.onRequest(runAgentCommand),
    follow.bind(),
    window.mp8.midi.onDump(async ({ entry, bytes }) => {
      cache.invalidateQueries({ key: keys.library })
      transfer.received(entry.kind)
      if (entry.kind === 'current') ui.songId = null
      await session.onReceived(entry, bytes)
    }),
    // Note-ons light up the keyboard map and feed MIDI learn for a focused note cell.
    window.mp8.midi.onActivity((m) => {
      const type = m[0] & 0xf0
      const note = m[1]
      if (type === 0x90 && m[2] > 0) {
        ui.playing = new Set([...ui.playing, note])
        ui.noteTarget?.set(note)
      } else if (type === 0x80 || (type === 0x90 && m[2] === 0)) {
        const next = new Set(ui.playing)
        next.delete(note)
        ui.playing = next
      }
    })
  )
  window.addEventListener('keydown', onKey)
  window.addEventListener('pointerdown', onPointer, true)
  window.addEventListener('pointerup', onPointer, true)
  window.addEventListener('pointercancel', onPointer, true)
  window.addEventListener('blur', onLeave)
  window.addEventListener('beforeunload', onLeave)
})
onUnmounted(() => {
  offs.forEach((f) => f())
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('pointerdown', onPointer, true)
  window.removeEventListener('pointerup', onPointer, true)
  window.removeEventListener('pointercancel', onPointer, true)
  window.removeEventListener('blur', onLeave)
  window.removeEventListener('beforeunload', onLeave)
})

function onPointer(e: PointerEvent): void {
  // Released only after the click it makes, which belongs to the setup that is open now.
  if (e.type === 'pointerdown') ui.pointerDown = true
  else setTimeout(() => (ui.pointerDown = false))
}
function onLeave(): void {
  ui.pointerDown = false
  void notes.release()
}

function isTextField(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null
  return (
    !!el &&
    (el.tagName === 'TEXTAREA' ||
      (el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'checkbox'))
  )
}

function onKey(e: KeyboardEvent): void {
  const mod = e.ctrlKey || e.metaKey
  if (e.key === 'Escape' && ui.dialog) {
    ui.dialog = null
    return
  }
  if (!mod) return
  const k = e.key.toLowerCase()
  if (k === 'p') {
    e.preventDefault()
    ui.dialog = ui.dialog === 'quickOpen' ? null : 'quickOpen'
  } else if (k === 's' && !e.altKey) {
    e.preventDefault()
    if (!e.repeat) void requestWrite(e.shiftKey)
  } else if (isTextField(e.target)) return
  else if (k === 'z' && !e.shiftKey) {
    e.preventDefault()
    session.undo()
  } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
    e.preventDefault()
    session.redo()
  }
}
</script>

<template>
  <div class="app">
    <TopBar />
    <aside class="sidebar">
      <SongList />
      <SlotGrid />
      <CaptureList />
    </aside>
    <main class="main">
      <Mp8Edits />
      <SongEditor v-if="songs.current" :key="songs.current.id" :song="songs.current" />
      <SetupEditor v-if="session.working" />
      <div v-else class="empty">
        <h2>No setup loaded yet</h2>
        <p>
          On the MP8, press <b>SYSTEM</b> → <b>Dump</b> and choose <b>Dump All Setup</b> (backs up
          all 256 setups, about 35&nbsp;s) or <b>Dump Current</b> (the setup you are playing). Every
          dump is saved automatically.
        </p>
        <button class="btn primary" @click="ui.dialog = 'receive'">Receive…</button>
      </div>
    </main>
    <SidePanel v-if="session.working" />

    <WriteDialog v-if="ui.dialog === 'write'" />
    <MergeDialog v-if="ui.dialog === 'merge' && session.current?.slot != null" />
    <QuickOpen v-if="ui.dialog === 'quickOpen'" />
    <ReceiveDialog v-if="ui.dialog === 'receive'" />
    <FirmwareDialog v-if="ui.dialog === 'firmware'" />
  </div>
</template>
