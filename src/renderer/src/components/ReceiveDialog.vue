<script setup lang="ts">
import Modal from './Modal.vue'
import { useTransfer, type ExpectKind } from '../stores/transfer'
import { useUi } from '../stores/ui'

const transfer = useTransfer()
const ui = useUi()

function start(kind: ExpectKind): void {
  transfer.expect(kind)
  ui.dialog = null
}
</script>

<template>
  <Modal title="Receive from the MP8" @close="ui.dialog = null">
    <p class="muted">
      The MP8 can't be asked for its data over MIDI, so start the dump on the instrument: press
      <b>SYSTEM</b>, go to the <b>Dump</b> page, pick the type below and confirm. Every dump is
      saved to History automatically, even without this dialog.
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
