<script setup lang="ts">
import { computed, ref } from 'vue'
import { diffOffsets, getName, slotLabel } from '@shared/mp8/sysex'
import { offsetLabel } from '@shared/mp8/layout'
import Modal from './Modal.vue'
import { useSession } from '../stores/session'
import { useTransfer } from '../stores/transfer'
import { useUi } from '../stores/ui'
import { useMidiStatus } from '../queries'

const session = useSession()
const transfer = useTransfer()
const ui = useUi()
const status = useMidiStatus()

const excluded = ref(new Set<number>())
const phase = ref<'review' | 'writing' | 'done' | 'error'>('review')
const error = ref('')
const written = ref<number[]>([])

const rows = computed(() =>
  session.pending.map((d) => {
    const stored = session.stored![d.slot!]
    const offs = diffOffsets(stored, d.record)
    const labels = [...new Set(offs.map(offsetLabel))]
    return {
      slot: d.slot!,
      name: getName(d.record),
      storedName: getName(stored),
      labels,
      conflict: session.conflicted.includes(d)
    }
  })
)
const selected = computed(() =>
  rows.value.filter((r) => !excluded.value.has(r.slot)).map((r) => r.slot)
)
function toggle(slot: number): void {
  const s = new Set(excluded.value)
  if (s.has(slot)) s.delete(slot)
  else s.add(slot)
  excluded.value = s
}

const base = computed(() => session.baseEntry)
const baseAgeMin = computed(() =>
  base.value ? Math.round((Date.now() - base.value.mtime) / 60000) : null
)
const stale = computed(() => session.baseUnverified || (baseAgeMin.value ?? 0) > 30)

function receiveFirst(): void {
  transfer.expect('all', 'base')
  ui.dialog = null
}

async function write(): Promise<void> {
  phase.value = 'writing'
  try {
    written.value = [...selected.value]
    await session.writeSlots(written.value)
    phase.value = 'done'
    transfer.expect('all', 'verify')
  } catch (e) {
    error.value = (e as Error).message.replace(/^Error invoking remote method '[^']+': /, '')
    phase.value = 'error'
  }
}
function close(): void {
  if (phase.value !== 'writing') ui.dialog = null
}
</script>

<template>
  <Modal title="Write to the MP8" wide @close="close">
    <template v-if="phase === 'review'">
      <p class="muted">
        These setups are stored in their slots. The MP8 only accepts all 256 slots at once, so the
        other
        {{ 256 - selected.length }} are sent back unchanged from
        <b>{{ session.baseLabel }}</b>
        <template v-if="base"> ({{ new Date(base.mtime).toLocaleString() }})</template>.
      </p>
      <div v-if="stale" class="callout warn">
        <b>Is that still what's on the MP8?</b>
        <template v-if="session.baseUnverified">
          The last write hasn't been confirmed by a Dump All yet.</template
        >
        <template v-else> It is {{ baseAgeMin }} minutes old.</template>
        Anything stored on the MP8 panel since then would be overwritten.
        <button class="btn small" @click="receiveFirst">Receive a fresh Dump All first</button>
      </div>
      <table class="write-table">
        <thead>
          <tr>
            <th />
            <th>Slot</th>
            <th>Setup</th>
            <th>What changes</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in rows" :key="r.slot" :class="{ excluded: excluded.has(r.slot) }">
            <td>
              <input type="checkbox" :checked="!excluded.has(r.slot)" @change="toggle(r.slot)" />
            </td>
            <td>
              <b>{{ slotLabel(r.slot) }}</b>
            </td>
            <td>
              {{ r.name }}
              <span v-if="r.name !== r.storedName" class="muted small"
                >(was {{ r.storedName }})</span
              >
              <span
                v-if="r.conflict"
                class="badge warn"
                title="This slot changed on the MP8 since you started editing; writing replaces that"
                >MP8 changed</span
              >
            </td>
            <td class="small">
              {{ r.labels.slice(0, 6).join(', ')
              }}<span v-if="r.labels.length > 6" class="muted">
                +{{ r.labels.length - 6 }} more</span
              >
            </td>
          </tr>
        </tbody>
      </table>
      <p class="muted small">
        Takes about 35 s. The exact image is saved to History before it is sent. Don't touch the MP8
        until it's done.
      </p>
    </template>

    <template v-else-if="phase === 'writing'">
      <p>Writing {{ written.length }} setup(s)… the progress bar at the top shows the time left.</p>
    </template>

    <template v-else-if="phase === 'done'">
      <p class="ok-text">
        ✓ Sent. {{ written.map(slotLabel).join(', ') }} are now stored on the MP8.
      </p>
      <div class="callout">
        <b>Check it (recommended):</b> on the MP8 do <b>SYSTEM → Dump → Dump All Setup</b>. The app
        waits for it and compares every byte with what it sent.
      </div>
      <p v-if="session.lastVerify" :class="session.lastVerify.ok ? 'ok-text' : 'error'">
        <template v-if="session.lastVerify.ok"
          >✓ Verified: the MP8 holds exactly what was written.</template
        >
        <template v-else
          >✗ {{ session.lastVerify.differing.length }} bytes differ from what was written.</template
        >
      </p>
    </template>

    <template v-else>
      <p class="error">Writing failed: {{ error }}</p>
      <p class="muted">Nothing was marked as written; your changes are still pending.</p>
    </template>

    <template #footer>
      <template v-if="phase === 'review'">
        <button class="btn" @click="close">Cancel</button>
        <button class="btn primary" :disabled="!selected.length || !status.output" @click="write">
          Write {{ selected.length }} {{ selected.length === 1 ? 'setup' : 'setups' }}
        </button>
      </template>
      <button v-else-if="phase !== 'writing'" class="btn primary" @click="close">Close</button>
    </template>
  </Modal>
</template>
