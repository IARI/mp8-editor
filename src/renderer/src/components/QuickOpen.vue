<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { slotLabel } from '@shared/mp8/sysex'
import { useFollow } from '../stores/follow'
import { useSession } from '../stores/session'
import { useUi } from '../stores/ui'

const session = useSession()
const follow = useFollow()
const ui = useUi()
const q = ref('')
const active = ref(0)
const input = ref<HTMLInputElement | null>(null)
onMounted(() => input.value?.focus())
onUnmounted(() => (ui.pickSetup = null))

/** Subsequence match on "6-8-C Afrika"; slot syntax and name prefixes rank first. */
const matches = computed(() => {
  const query = q.value.trim().toLowerCase()
  const all = session.setupList.map(({ slot, name }) => ({
    i: slot,
    text: `${slotLabel(slot)} ${name}`,
    n: name
  }))
  if (!query) return all.slice(0, 50)
  const scored: { i: number; text: string; n: string; score: number }[] = []
  for (const x of all) {
    const t = x.text.toLowerCase()
    let score = -1
    if (t.startsWith(query)) score = 100
    else if (x.n.toLowerCase().startsWith(query)) score = 90
    else if (t.includes(query)) score = 50
    else {
      let p = 0
      for (const ch of t) if (ch === query[p]) p++
      if (p === query.length) score = 10
    }
    if (score >= 0) scored.push({ ...x, score })
  }
  return scored.sort((a, b) => b.score - a.score || a.i - b.i).slice(0, 50)
})

function open(i: number): void {
  const pick = ui.pickSetup
  if (pick) pick(i)
  else {
    ui.songId = null
    follow.openSlot(i)
  }
  ui.dialog = null
}
function onKey(e: KeyboardEvent): void {
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    active.value = Math.min(matches.value.length - 1, active.value + 1)
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    active.value = Math.max(0, active.value - 1)
  } else if (e.key === 'Enter' && matches.value[active.value]) open(matches.value[active.value].i)
  else if (e.key === 'Escape') ui.dialog = null
}
</script>

<template>
  <div class="modal-backdrop top" @mousedown.self="ui.dialog = null">
    <div class="quick">
      <input
        ref="input"
        v-model="q"
        :placeholder="
          ui.pickSetup ? 'Choose a setup: name or 6-8-C…' : 'Go to setup: name or 6-8-C…'
        "
        spellcheck="false"
        @input="active = 0"
        @keydown="onKey"
      />
      <ul>
        <li
          v-for="(m, n) in matches"
          :key="m.i"
          :class="{ active: n === active, pending: session.pendingSlots.has(m.i) }"
          @mousedown.prevent="open(m.i)"
        >
          <b>{{ slotLabel(m.i) }}</b> {{ m.n }}
        </li>
      </ul>
    </div>
  </div>
</template>
