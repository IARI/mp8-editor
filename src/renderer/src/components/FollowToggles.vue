<script setup lang="ts">
import { computed } from 'vue'
import { useFirmware } from '../stores/firmware'
import { useFollow } from '../stores/follow'

/** Two arrows between "Editor" and "MP8": who opens the setup that the other one opens. */
const follow = useFollow()
const firmware = useFirmware()

const LIVE = 'Live is separate: it sends what you change, this is about opening setups.'
const fromPiano = computed(() => {
  const what = 'The editor follows the MP8: choose a setup on the piano and it opens here.'
  const now = !follow.editorFollows
    ? 'Off.'
    : follow.reports
      ? 'On.'
      : firmware.status.mp8
        ? 'Not possible now: the MP8 needs the firmware V2.15 Editor 6 or later (click the connection status, then MP8 firmware…).'
        : 'Waiting for the MP8. Needs its firmware V2.15 Editor 6 or later.'
  return { missing: follow.editorFollows && !follow.reports, title: `${what}\n${now}` }
})
const toPiano = computed(() => {
  const what =
    'The MP8 follows the editor: open a setup here and the piano goes there, with your unwritten changes.'
  const lost = 'Changes made on the panel of the MP8 and not stored there are lost.'
  const now = !follow.pianoFollows
    ? 'Off.'
    : follow.chooses
      ? 'On.'
      : 'Without the firmware V2.15 Editor 5 or later, the setup is only sent for playing; the MP8 stays in its slot.'
  return {
    missing: follow.pianoFollows && !follow.chooses,
    title: `${what} ${lost}\n${now}\n${LIVE}`
  }
})
</script>

<template>
  <span class="follow" role="group" aria-label="Follow each other">
    Editor
    <span class="follow-arrows">
      <button
        :class="{ on: follow.pianoFollows, missing: toPiano.missing }"
        :aria-pressed="follow.pianoFollows"
        aria-label="The MP8 follows the editor"
        :title="toPiano.title"
        @click="follow.pianoFollows = !follow.pianoFollows"
      >
        <svg viewBox="0 0 26 8" aria-hidden="true">
          <path d="M1 4H20" />
          <path class="tip" d="M19 0.5L25 4L19 7.5Z" />
        </svg>
      </button>
      <button
        :class="{ on: follow.editorFollows, missing: fromPiano.missing }"
        :aria-pressed="follow.editorFollows"
        aria-label="The editor follows the MP8"
        :title="fromPiano.title"
        @click="follow.editorFollows = !follow.editorFollows"
      >
        <svg viewBox="0 0 26 8" aria-hidden="true">
          <path d="M25 4H6" />
          <path class="tip" d="M7 0.5L1 4L7 7.5Z" />
        </svg>
      </button>
    </span>
    MP8
  </span>
</template>
