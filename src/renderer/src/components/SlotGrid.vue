<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { slotLabel } from '@shared/mp8/sysex'
import { useSession } from '../stores/session'
import { useUi } from '../stores/ui'

const session = useSession()
const ui = useUi()
const bank = ref(1)

const activeIndex = computed(() => session.current?.slot ?? session.referenceIndex)
watch(activeIndex, (i) => {
  if (i !== null && i !== undefined) bank.value = Math.floor(i / 32) + 1
})

/** Set while a linked setup is open: all its copies light up. */
const activeSetup = computed(() => session.linked?.id)
function open(index: number): void {
  ui.songId = null
  session.openSlot(index)
}

const bankPending = computed(() => {
  const counts = Array(9).fill(0)
  for (const s of session.pendingSlots) counts[Math.floor(s / 32) + 1]++
  return counts
})

/** rows = setup number 1-8, columns = variation A-D */
const rows = computed(() =>
  Array.from({ length: 8 }, (_, n) =>
    Array.from({ length: 4 }, (_, v) => {
      const index = (bank.value - 1) * 32 + n * 4 + v
      return {
        index,
        name: session.slotNames[index] ?? '',
        pending: session.pendingSlots.has(index),
        song: session.layout.get(index)?.song,
        copy: !!activeSetup.value && session.layout.get(index)?.setup === activeSetup.value
      }
    })
  )
)
</script>

<template>
  <section class="panel slots">
    <div class="panel-head">
      <h3>Stored setups</h3>
      <button class="link small" title="Ctrl+P" @click="ui.dialog = 'quickOpen'">
        Find… <kbd>Ctrl+P</kbd>
      </button>
    </div>

    <p v-if="!session.stored" class="muted small">
      Do a <b>Dump All Setup</b> on the MP8 (or click <b>Receive…</b>) to see all 256 setups here.
    </p>

    <template v-else>
      <div class="banks">
        <button
          v-for="b in 8"
          :key="b"
          class="bank"
          :class="{ active: b === bank }"
          @click="bank = b"
        >
          {{ b }}<span v-if="bankPending[b]" class="dot" />
        </button>
      </div>
      <div class="grid">
        <div class="grid-head" />
        <div v-for="v in 'ABCD'" :key="v" class="grid-head">{{ v }}</div>
        <template v-for="(row, n) in rows" :key="n">
          <div class="grid-row-label">{{ bank }}-{{ n + 1 }}</div>
          <button
            v-for="cell in row"
            :key="cell.index"
            class="cell"
            :class="{ active: cell.index === activeIndex, pending: cell.pending, copy: cell.copy }"
            :title="`${slotLabel(cell.index)}  ${cell.name}${cell.song ? '  (part of a pedal song)' : ''}${cell.pending ? '  (changed, not written yet)' : ''}`"
            @click="open(cell.index)"
          >
            <span v-if="cell.song" class="foot" aria-hidden="true">👣</span>{{ cell.name }}
          </button>
        </template>
      </div>
    </template>
  </section>
</template>
