<script setup lang="ts">
import Modal from './Modal.vue'
import { useTransfer, type ExpectKind } from '../stores/transfer'
import { useUi } from '../stores/ui'

const transfer = useTransfer()
const ui = useUi()

function start(kind: ExpectKind): void {
  transfer.expect(kind)
  // Only the editor's own firmware reacts; with Kawai's, the user starts the dump on the panel.
  if (kind !== 'sounds') void window.mp8.midi.requestDump(kind).catch(() => undefined)
  ui.dialog = null
}
</script>

<template>
  <Modal title="Receive from the MP8" @close="ui.dialog = null">
    <p class="muted">
      With the MP8 Editor firmware (V2.15Y or later), the editor fetches setups by itself. Otherwise
      pick the type here, then start it on the instrument: press <b>SYSTEM</b>, go to the
      <b>Dump</b> page and confirm. Every dump is saved to History automatically.
    </p>
    <div class="receive-options">
      <button class="option" @click="start('all')">
        <b>Dump All Setup</b>
        <span class="muted small"
          >All 256 setups (about 35 s). Becomes the stored state the editor compares against.</span
        >
      </button>
      <button class="option" @click="start('current')">
        <b>Dump Current</b>
        <span class="muted small"
          >The setup you are playing right now, including unsaved panel edits. Opens in its
          slot.</span
        >
      </button>
      <button class="option" @click="start('sounds')">
        <b>Dump All Sound</b>
        <span class="muted small">The 256 editable sounds (firmware 2.x). Kept as a backup.</span>
      </button>
    </div>
  </Modal>
</template>
