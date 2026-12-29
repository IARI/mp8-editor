<script setup lang="ts">
import { slotLabel } from '@shared/mp8/sysex'
import { useSession } from '../stores/session'

/** A received dump shows that a linked setup was changed on the MP8: ask which version counts. */
const session = useSession()
</script>

<template>
  <div v-for="e in session.mp8Edits" :key="e.setup" class="callout mp8-edit">
    <span>
      <b>{{ session.songs.setups[e.setup]?.name }}</b> was changed on the MP8, in slot
      {{ slotLabel(e.slot) }}. It is used in several slots, and they still have your version.
    </span>
    <button class="btn small" @click="session.resolveMp8Edit(e, true)">
      Use the MP8's version everywhere
    </button>
    <button class="btn small" @click="session.resolveMp8Edit(e, false)">Keep mine</button>
  </div>
</template>
