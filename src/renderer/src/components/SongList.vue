<script setup lang="ts">
import { computed } from 'vue'
import { slotLabel } from '@shared/mp8/sysex'
import { chainOf, type Song } from '@shared/mp8/songs'
import { useFollow } from '../stores/follow'
import { useSession } from '../stores/session'
import { useSongs } from '../stores/songs'
import { useUi } from '../stores/ui'

const session = useSession()
const follow = useFollow()
const songs = useSongs()
const ui = useUi()

const ready = computed(() => !!session.stored && session.songsReady)

function range(s: Song): string {
  if (s.start === null) return 'no parts yet'
  const n = chainOf(s).length
  return n === 1 ? slotLabel(s.start) : `${slotLabel(s.start)} to ${slotLabel(s.start + n - 1)}`
}
function open(s: Song): void {
  songs.clearMessages()
  ui.songId = s.id
  if (s.start !== null) follow.openSlot(s.start)
}
/** The open setup becomes the first part; a capture has no slot to start from. */
function create(): void {
  songs.create(session.current?.slot ?? null)
}
</script>

<template>
  <section class="panel songs">
    <div class="panel-head">
      <h3>Pedal songs</h3>
      <button
        class="link small"
        :disabled="!ready"
        title="Start a song with the setup that is open now"
        @click="create"
      >
        + New song
      </button>
    </div>
    <p v-if="session.songsError" class="error small">{{ session.songsError }}</p>
    <p v-else-if="!songs.list.length" class="muted small">
      Step through setups with the foot switch. Open a setup, then click New song.
    </p>
    <ul>
      <li v-for="s in songs.list" :key="s.id">
        <button class="song-row" :class="{ active: s.id === ui.songId }" @click="open(s)">
          <span class="song-name"
            ><span class="foot" aria-hidden="true">👣</span> {{ s.name }}</span
          >
          <span class="muted small">{{ range(s) }}</span>
        </button>
      </li>
    </ul>
  </section>
</template>
