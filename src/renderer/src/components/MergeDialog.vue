<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { diffOffsets, getName, slotLabel } from '@shared/mp8/sysex'
import { offsetLabel } from '@shared/mp8/layout'
import type { ConflictChoice } from '@shared/mp8/merge'
import Modal from './Modal.vue'
import { useSession } from '../stores/session'
import { useUi } from '../stores/ui'

/**
 * Three-way merge: carry the current setup's changes (stored → edited) over to other setups,
 * keeping everything that makes those setups different. Results become pending drafts.
 */
const session = useSession()
const ui = useUi()

const src = computed(() => session.current!)
const srcSlot = computed(() => src.value.slot!)
const srcName = computed(
  () => session.linked?.name ?? getName(session.reference ?? src.value.record)
)
const setups = computed(() => session.setupList.map(({ slot, name }) => ({ i: slot, n: name })))
const nameOf = (slot: number): string => setups.value.find((x) => x.i === slot)?.n ?? ''
const changeLabels = computed(() => session.changes.map((c) => c.label))

const query = ref('')
const targets = ref<number[]>([])
const choices = reactive<Record<number, Record<number, ConflictChoice>>>({})

/** Setups whose name starts like this one's (e.g. "Afrika Solo" for "Afrika"). */
const suggestions = computed(() => {
  const stem = srcName.value.toLowerCase().split(/\s+/)[0].slice(0, 5)
  if (stem.length < 3) return []
  return setups.value.filter((x) => x.i !== srcSlot.value && x.n.toLowerCase().startsWith(stem))
})
const results = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return []
  return setups.value
    .filter(
      (x) =>
        x.i !== srcSlot.value &&
        (x.n.toLowerCase().includes(q) || slotLabel(x.i).toLowerCase() === q)
    )
    .slice(0, 12)
})

function toggle(i: number): void {
  targets.value = targets.value.includes(i)
    ? targets.value.filter((t) => t !== i)
    : [...targets.value, i]
  choices[i] ??= {}
}

const previews = computed(() => {
  void session.rev
  return targets.value.map((slot) => {
    const r = session.previewMerge(slot, choices[slot] ?? {})
    const group = (offs: number[]) => [...new Set(offs.map(offsetLabel))]
    return {
      slot,
      name: nameOf(slot),
      applied: r ? group(r.applied) : [],
      kept: r ? group(r.kept) : [],
      conflicts: r?.conflicts ?? [],
      changes: r ? diffOffsets(session.stored![slot], r.record).length : 0
    }
  })
})

function choose(slot: number, offset: number, c: ConflictChoice): void {
  choices[slot] = { ...(choices[slot] ?? {}), [offset]: c }
}

function apply(): void {
  session.applyMerge(targets.value.map((slot) => ({ slot, choices: choices[slot] ?? {} })))
  ui.dialog = null
}
</script>

<template>
  <Modal :title="`Apply changes of “${srcName}” to other setups`" wide @close="ui.dialog = null">
    <p class="muted">
      Carries over what you changed in <b>{{ slotLabel(srcSlot) }} {{ srcName }}</b> ({{
        changeLabels.length
      }}
      changes: {{ changeLabels.slice(0, 5).join(', ')
      }}<template v-if="changeLabels.length > 5">, …</template>). Each target keeps its own
      differences, e.g. its zones. The results become pending changes; nothing is sent until you
      write.
    </p>

    <div class="merge-pick">
      <div>
        <h3>Suggested</h3>
        <p v-if="!suggestions.length" class="muted small">No setup with a similar name.</p>
        <label v-for="s in suggestions" :key="s.i" class="check-row">
          <input type="checkbox" :checked="targets.includes(s.i)" @change="toggle(s.i)" />
          <b>{{ slotLabel(s.i) }}</b> {{ s.n }}
        </label>
      </div>
      <div>
        <h3>Any setup</h3>
        <input v-model="query" class="search" placeholder="Search name or 6-8-B…" />
        <label v-for="s in results" :key="s.i" class="check-row">
          <input type="checkbox" :checked="targets.includes(s.i)" @change="toggle(s.i)" />
          <b>{{ slotLabel(s.i) }}</b> {{ s.n }}
        </label>
      </div>
    </div>

    <div v-for="p in previews" :key="p.slot" class="merge-preview">
      <h4>{{ slotLabel(p.slot) }} {{ p.name }}</h4>
      <div class="merge-cols">
        <div>
          <div class="muted small">Takes over ({{ p.applied.length }})</div>
          <div class="chips">
            <span v-for="l in p.applied" :key="l" class="chip ok">{{ l }}</span>
          </div>
        </div>
        <div>
          <div class="muted small">Keeps its own ({{ p.kept.length }})</div>
          <div class="chips">
            <span v-for="l in p.kept" :key="l" class="chip">{{ l }}</span>
          </div>
        </div>
      </div>
      <div v-if="p.conflicts.length" class="conflicts">
        <div class="muted small">Changed in both: choose which value wins</div>
        <div v-for="c in p.conflicts" :key="c.offset" class="conflict-row">
          <span>{{ offsetLabel(c.offset) }}</span>
          <label
            ><input
              type="radio"
              :name="`c${p.slot}-${c.offset}`"
              :checked="choices[p.slot]?.[c.offset] !== 'source'"
              @change="choose(p.slot, c.offset, 'target')"
            />
            keep {{ c.target }}</label
          >
          <label
            ><input
              type="radio"
              :name="`c${p.slot}-${c.offset}`"
              :checked="choices[p.slot]?.[c.offset] === 'source'"
              @change="choose(p.slot, c.offset, 'source')"
            />
            take {{ c.source }}</label
          >
          <span class="muted small">(stored {{ c.base }})</span>
        </div>
      </div>
    </div>

    <template #footer>
      <button class="btn" @click="ui.dialog = null">Cancel</button>
      <button class="btn primary" :disabled="!targets.length" @click="apply">
        Apply to {{ targets.length }} {{ targets.length === 1 ? 'setup' : 'setups' }}
      </button>
    </template>
  </Modal>
</template>
