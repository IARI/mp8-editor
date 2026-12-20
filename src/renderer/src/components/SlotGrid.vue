<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { slotLabel } from '@shared/mp8/sysex'
import { useSession } from '../stores/session'

const session = useSession()
const bank = ref(1)
const query = ref('')

const activeIndex = computed(() =>
  session.origin?.kind === 'slot' ? session.origin.index : session.referenceIndex
)
watch(activeIndex, (i) => {
  if (i !== null && i !== undefined) bank.value = Math.floor(i / 32) + 1
})

const matches = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return null
  return session.storedNames
    .map((name, index) => ({ name, index }))
    .filter((s) => s.name.toLowerCase().includes(q))
})

/** rows = setup number 1-8, columns = variation A-D */
const rows = computed(() =>
  Array.from({ length: 8 }, (_, n) =>
    Array.from({ length: 4 }, (_, v) => {
      const index = (bank.value - 1) * 32 + n * 4 + v
      return { index, name: session.storedNames[index] ?? '' }
    })
  )
)
</script>

<template>
  <section class="panel slots">
    <div class="panel-head">
      <h3>Stored setups</h3>
      <input v-model="query" class="search" placeholder="Search…" />
    </div>

    <p v-if="!session.stored" class="muted small">
      Do a <b>Dump All</b> on the MP8 to see all 256 setups here.
    </p>

    <template v-else-if="matches">
      <ul class="results">
        <li v-for="m in matches" :key="m.index">
          <button
            class="slot"
            :class="{ active: m.index === activeIndex }"
            @click="session.openSlot(m.index)"
          >
            <span class="slot-label">{{ slotLabel(m.index) }}</span>
            <span class="slot-name">{{ m.name }}</span>
          </button>
        </li>
        <li v-if="!matches.length" class="muted small">No setup matches.</li>
      </ul>
    </template>

    <template v-else>
      <div class="banks">
        <button
          v-for="b in 8"
          :key="b"
          class="bank"
          :class="{ active: b === bank }"
          @click="bank = b"
        >
          {{ b }}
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
            :class="{ active: cell.index === activeIndex }"
            :title="`${slotLabel(cell.index)}  ${cell.name}`"
            @click="session.openSlot(cell.index)"
          >
            {{ cell.name }}
          </button>
        </template>
      </div>
    </template>
  </section>
</template>
