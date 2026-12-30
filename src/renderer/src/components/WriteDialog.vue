<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { diffOffsets, getName, slotLabel } from '@shared/mp8/sysex'
import { offsetLabel } from '@shared/mp8/layout'
import Modal from './Modal.vue'
import { useSession } from '../stores/session'
import { useUi } from '../stores/ui'
import { useFirmware } from '../stores/firmware'
import { useTransfer } from '../stores/transfer'
import { errorText, useMidiStatus } from '../queries'

const session = useSession()
const ui = useUi()
const status = useMidiStatus()
const firmware = useFirmware()
const transfer = useTransfer()
/** Kawai's firmware only accepts all setups at once. */
const remote = computed(() => !!firmware.status.mp8?.remote)

/** Rows the user unticked. The slots of songs only make sense together, so they are one choice. */
const excluded = ref(new Set<number>())
const phase = ref<'review' | 'writing' | 'done' | 'error'>('review')
const error = ref('')
const written = ref<number[]>([])

const rows = computed(() =>
  session.pending.map((d) => {
    const stored = session.stored![d.slot!]
    const offs = diffOffsets(stored, d.record)
    const part = session.layout.get(d.slot!)
    const song = session.songs.songs.find((x) => x.id === part?.song)
    const labels = [...new Set(offs.map(offsetLabel))]
    return {
      slot: d.slot!,
      name: getName(d.record),
      storedName: getName(stored),
      labels,
      song: song && part ? `${song.name}, part ${part.step! + 1}` : part ? 'linked copy' : '',
      conflict: session.conflicted.includes(d)
    }
  })
)
const selected = computed(() =>
  rows.value.filter((r) => !excluded.value.has(r.slot)).map((r) => r.slot)
)
function toggle(slot: number): void {
  const s = new Set(excluded.value)
  const group = session.layout.has(slot)
    ? rows.value.map((r) => r.slot).filter((x) => session.layout.has(x))
    : [slot]
  const add = !s.has(slot)
  for (const x of group) {
    if (add) s.add(x)
    else s.delete(x)
  }
  excluded.value = s
}

/** Whether the slots were compared with the MP8 before writing, and read back afterwards. */
const checked = ref<'busy' | 'yes' | 'no'>('busy')
const verified = ref<'busy' | 'yes' | 'no' | number[]>('busy')
/** Ctrl+Shift+S: write without asking, unless the MP8 has changes that would be lost. */
const direct = ref(ui.writeDirectly)
ui.writeDirectly = false
const writeButton = ref<HTMLButtonElement | null>(null)
let closed = false
onUnmounted(() => (closed = true))

onMounted(async () => {
  try {
    await session.readSlots(session.pending.map((d) => d.slot!))
    checked.value = 'yes'
  } catch {
    checked.value = 'no' // e.g. Kawai's firmware, which can't be asked
  }
  if (closed) return
  if (direct.value && !rows.value.length) {
    transfer.tell('Nothing to write: the MP8 has it all')
    return close()
  }
  const conflict = rows.value.some((r) => r.conflict) || session.mp8Edits.length > 0
  if (direct.value && !conflict && status.value.output) return write()
  direct.value = false
  await nextTick()
  writeButton.value?.focus() // Enter confirms
})

async function write(): Promise<void> {
  phase.value = 'writing'
  try {
    written.value = [...selected.value]
    const single = await session.writeSlots(written.value)
    phase.value = 'done'
    if (single) {
      checked.value = 'yes'
      verified.value = 'yes' // read back while writing
      closeIfDirect()
    } else if (checked.value === 'yes') void verify()
  } catch (e) {
    error.value = errorText(e)
    phase.value = 'error'
  }
}
async function verify(): Promise<void> {
  // The MP8 may still be busy storing, so give it a few tries.
  for (let i = 0; i < 4; i++) {
    try {
      const wrong = await session.readSlots(written.value, true)
      verified.value = wrong.length ? wrong : 'yes'
      if (!wrong.length) closeIfDirect()
      return
    } catch {
      verified.value = 'no'
      await new Promise((r) => setTimeout(r, 1500))
      if (i < 3) verified.value = 'busy'
    }
  }
}
/** All is well, so there is nothing to read or click. */
function closeIfDirect(): void {
  if (!direct.value || closed) return
  transfer.tell(`Stored on the MP8: ${written.value.map(slotLabel).join(', ')}`)
  close()
}
function close(): void {
  if (phase.value !== 'writing') ui.dialog = null
}
</script>

<template>
  <Modal title="Write to the MP8" wide @close="close">
    <template v-if="phase === 'review'">
      <p class="muted">
        These setups are stored in their slots.
        <template v-if="!remote">
          The MP8 only accepts all 256 slots at once, so the other {{ 256 - selected.length }} are
          sent along unchanged.
        </template>
      </p>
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
              <span v-if="r.song" class="muted small"
                ><span class="foot" aria-hidden="true">👣</span> {{ r.song }}</span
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
      <p v-if="session.mp8Edits.length" class="callout warn">
        A setup that is used in several slots was changed on the MP8. Close this and choose at the
        top of the window which version counts, or writing replaces the MP8's.
      </p>
      <p class="muted small">
        <template v-if="checked === 'busy'">Checking these slots on the MP8…</template>
        <template v-else-if="checked === 'yes'"
          >Compared with what the MP8 has stored now.</template
        >
      </p>
      <p class="muted small">
        {{ remote ? 'A few setups take some seconds, many about 35 s.' : 'Takes about 35 s.' }} All
        256 setups as they will be are saved to History first. Don't touch the MP8 until it's done.
      </p>
    </template>

    <template v-else-if="phase === 'writing'">
      <p>
        Writing {{ written.length }} {{ written.length === 1 ? 'setup' : 'setups' }}… Don't switch
        the MP8 off.
      </p>
    </template>

    <template v-else-if="phase === 'done'">
      <p class="ok-text">
        ✓ Sent. {{ written.map(slotLabel).join(', ') }} are now stored on the MP8.
      </p>
      <template v-if="checked === 'yes'">
        <p v-if="verified === 'busy'" class="muted">Reading them back to check…</p>
        <p v-else-if="verified === 'yes'" class="ok-text">✓ Read back: the MP8 holds them.</p>
        <p v-else-if="verified === 'no'" class="muted">
          They could not be read back, so this is not checked.
        </p>
        <p v-else class="error">
          The MP8 holds something else in {{ verified.map(slotLabel).join(', ') }}. Your version is
          still in the editor: write again.
        </p>
      </template>
    </template>

    <template v-else>
      <p class="error">Writing failed: {{ error }}</p>
      <p class="muted">Nothing was marked as written; your changes are still pending.</p>
    </template>

    <template #footer>
      <template v-if="phase === 'review'">
        <button class="btn" @click="close">Cancel</button>
        <button
          ref="writeButton"
          class="btn primary"
          :disabled="direct || !selected.length || !status.output || checked === 'busy'"
          @click="write"
        >
          Write {{ selected.length }} {{ selected.length === 1 ? 'setup' : 'setups' }}
        </button>
      </template>
      <button v-else-if="phase !== 'writing'" class="btn primary" @click="close">Close</button>
    </template>
  </Modal>
</template>
