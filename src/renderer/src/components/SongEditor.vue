<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { slotLabel } from '@shared/mp8/sysex'
import { chainOf, partName, type Song } from '@shared/mp8/songs'
import { useFirmware } from '../stores/firmware'
import { useFollow } from '../stores/follow'
import { useSession } from '../stores/session'
import { useSongs } from '../stores/songs'
import { useUi } from '../stores/ui'
import RemoteControl from './RemoteControl.vue'

/** A song: its parts in playing order, and where they sit on the MP8. */
const props = defineProps<{ song: Song }>()
const session = useSession()
const firmware = useFirmware()
const follow = useFollow()
const songs = useSongs()
const ui = useUi()

const COLORS = ['#6fb4ff', '#f2915a', '#5cc28a', '#c58af9', '#e8d05a', '#ef7fa8', '#5accc4']

/** The song's setups in order of appearance, each with a letter and color. */
const setups = computed(() =>
  [...new Set(props.song.steps)].map((id, i) => ({
    id,
    name: session.songs.setups[id].name,
    letter: String.fromCharCode(65 + (i % 26)),
    color: COLORS[i % COLORS.length]
  }))
)
const lookOf = (id: string) => setups.value.find((s) => s.id === id)
const parts = computed(() =>
  props.song.steps.map((id, i) => ({
    ...lookOf(id)!,
    label: partName(session.songs.setups[id].name, i, props.song.tag),
    slot: slotLabel(props.song.start! + i)
  }))
)

const selected = ref(0)
watch(
  () => props.song.steps.length,
  (n) => (selected.value = Math.max(0, Math.min(selected.value, n - 1)))
)
function select(i: number): void {
  selected.value = i
  if (props.song.start !== null) follow.openSlot(props.song.start + i)
}
// The pedal steps through the parts on the MP8.
watch(
  () => session.openedSlot,
  (slot) => {
    const i = (slot ?? -1) - (props.song.start ?? 256)
    if (i >= 0 && i < props.song.steps.length) selected.value = i
  }
)

function addOther(): void {
  ui.pickSetup = (slot) => {
    if (songs.addSlot(props.song, slot)) select(props.song.steps.length)
  }
  ui.dialog = 'quickOpen'
}
function add(id: string): void {
  if (songs.addSetup(props.song, id)) select(props.song.steps.length)
}
function move(from: number, to: number): void {
  if (songs.moveStep(props.song, from, to)) select(to)
}
function removePart(i: number): void {
  songs.removeStep(props.song, i)
}
function variant(): void {
  if (songs.makeVariant(props.song, selected.value)) select(selected.value)
}
/** A change that is refused, or waits for a confirmation, must not leave the box ticked. */
function toggleOption(e: Event, option: 'tag' | 'guard' | 'loop'): void {
  const box = e.target as HTMLInputElement
  if (option === 'tag') songs.setTag(props.song, box.checked)
  else if (option === 'loop') songs.setLoop(props.song, box.checked)
  else songs.setGuard(props.song, box.checked)
  box.checked = songs.list.find((s) => s.id === props.song.id)?.[option] ?? box.checked
}
/** Only useful while another slot shares the setup. */
const canSplit = computed(() => {
  const id = props.song.steps[selected.value]
  return !!id && [...session.layout.values()].filter((p) => p.setup === id).length > 1
})

const drag = ref<number | null>(null)
function drop(to: number): void {
  if (drag.value !== null) move(drag.value, to)
  drag.value = null
}

const end = computed(() => (props.song.start ?? 0) + chainOf(props.song).length)
const after = computed(() =>
  end.value < 256 ? (session.slotNames[end.value] ?? '') : 'whatever follows 8-8-D'
)
const range = computed(() => {
  const s = props.song.start!
  return end.value - s === 1 ? slotLabel(s) : `${slotLabel(s)} to ${slotLabel(end.value - 1)}`
})
const buttons = computed(() => slotLabel(props.song.start!).split('-').join(', '))

const fitStarts = computed(() => new Set(songs.fits.map((f) => f.start)))
const alternatives = computed(() =>
  songs.fits
    .map((f) => f.start)
    .filter((s) => s % 4 === 0 && s !== props.song.start)
    .slice(0, 3)
)
const map = computed(() => {
  void session.rev
  return Array.from({ length: 256 }, (_, slot) => {
    const p = session.layout.get(slot)
    const look = p && lookOf(p.setup)
    const mine = p?.song === props.song.id
    const kind = mine ? 'mine' : look ? 'copy' : p ? 'used' : songs.free[slot] ? 'free' : 'used'
    const fits = fitStarts.value.has(slot) && slot !== props.song.start
    return {
      slot,
      kind,
      fits,
      letter: look?.letter ?? '',
      color: look?.color,
      title: `${slotLabel(slot)} ${session.slotNames[slot] ?? ''}${fits ? ' (click to start the song here)' : ''}`
    }
  })
})
const busy = computed(() => session.writing)
</script>

<template>
  <section class="song">
    <div class="song-head">
      <input
        class="name-input song-title"
        :value="song.name"
        spellcheck="false"
        aria-label="Song name"
        @change="songs.rename(song.id, ($event.target as HTMLInputElement).value)"
      />
      <span class="muted small">
        <template v-if="firmware.status.mp8?.pedalRoles">
          The pedal steps through the parts, whatever SYSTEM → Foot SW says.
        </template>
        <template v-else>
          On the MP8, set <b>SYSTEM → Foot SW → Setup+</b> once, so the pedal steps to the next
          setup.
        </template>
      </span>
      <span class="spacer" />
      <button class="btn small" :disabled="busy" @click="songs.remove(song.id)">Delete song</button>
      <button class="icon-btn big" title="Close the song" @click="ui.songId = null">✕</button>
    </div>

    <div v-if="songs.error" class="callout warn" role="alert">{{ songs.error }}</div>
    <div v-if="songs.pendingMove?.song === song.id" class="callout warn" role="alert">
      This no longer fits at {{ slotLabel(songs.pendingMove.from) }}, where the song is on the MP8
      now. It would start at <b>{{ slotLabel(songs.pendingMove.to) }}</b> instead.
      <button class="btn small primary" @click="songs.pendingMove.apply()">
        Move to {{ slotLabel(songs.pendingMove.to) }}
      </button>
      <button class="btn small" @click="songs.clearMessages()">Cancel</button>
    </div>

    <div class="chain">
      <template v-for="(p, i) in parts" :key="i">
        <span v-if="i" class="chain-arrow" title="Press the pedal">→</span>
        <div
          class="part"
          :class="{ selected: i === selected }"
          :style="{ '--pc': p.color }"
          :draggable="!busy"
          @dragstart="drag = i"
          @dragend="drag = null"
          @dragover="drag !== null && $event.preventDefault()"
          @drop.prevent="drop(i)"
        >
          <button class="part-main" @click="select(i)">
            <span class="part-top">
              <span class="letter">{{ p.letter }}</span>
              <span class="muted small mono">{{ p.slot }}</span>
            </span>
            <span class="part-name">{{ p.label }}</span>
          </button>
          <div class="part-tools">
            <button
              class="icon-btn"
              :disabled="!i || busy"
              :aria-label="`Move part ${i + 1} earlier`"
              @click="move(i, i - 1)"
            >
              ‹
            </button>
            <button
              class="icon-btn"
              :disabled="i === parts.length - 1 || busy"
              :aria-label="`Move part ${i + 1} later`"
              @click="move(i, i + 1)"
            >
              ›
            </button>
            <span class="spacer" />
            <button
              class="icon-btn"
              :disabled="busy"
              :aria-label="`Remove part ${i + 1}`"
              @click="removePart(i)"
            >
              ✕
            </button>
          </div>
        </div>
      </template>
      <template v-if="parts.length">
        <span class="chain-arrow">→</span>
        <div class="part-end muted small">
          <template v-if="song.loop">Back to the first part</template>
          <template v-else-if="song.guard"
            >One extra press stays on “{{ parts[parts.length - 1].name }}”</template
          >
          <template v-else>An extra press leaves the song, to “{{ after }}”</template>
        </div>
      </template>
      <p v-else class="muted">Add the first part.</p>
    </div>

    <div class="song-row-tools">
      <span class="muted small">Add part:</span>
      <button
        v-for="s in setups"
        :key="s.id"
        class="btn small"
        :style="{ '--pc': s.color }"
        :disabled="busy"
        @click="add(s.id)"
      >
        <span class="letter">{{ s.letter }}</span> {{ s.name }}
      </button>
      <button class="btn small" :disabled="busy" @click="addOther">Other setup…</button>
      <span class="spacer" />
      <button
        v-if="canSplit"
        class="btn small"
        :disabled="busy"
        title="Give this part its own copy of the setup, which you can then edit separately"
        @click="variant"
      >
        Make part {{ selected + 1 }} different
      </button>
    </div>

    <div class="song-row-tools">
      <label class="toggle small">
        <input
          type="checkbox"
          :checked="song.tag"
          :disabled="busy"
          @change="toggleOption($event, 'tag')"
        />
        Show part numbers on the MP8 display
      </label>
      <label
        class="toggle small"
        title="Needs the MP8 Editor firmware, V2.15Z or later. With other firmware the pedal leaves the song after the last part."
      >
        <input
          type="checkbox"
          :checked="!!song.loop"
          :disabled="busy"
          @change="toggleOption($event, 'loop')"
        />
        Start over after the last part
      </label>
      <label v-if="!song.loop" class="toggle small">
        <input
          type="checkbox"
          :checked="song.guard"
          :disabled="busy"
          @change="toggleOption($event, 'guard')"
        />
        Protect against one extra press at the end (uses one more slot)
      </label>
    </div>

    <template v-if="song.start !== null">
      <div class="song-row-tools">
        <span>
          <b>{{ range }}</b>. To start on stage, press <b>SETUP, {{ buttons }}</b
          >.
        </span>
        <span class="spacer" />
        <span class="muted small">Position:</span>
        <button
          class="btn small"
          :class="{ on: !song.pinned }"
          :disabled="busy"
          @click="songs.setStart(song, null)"
        >
          Automatic
        </button>
        <button
          v-for="s in alternatives"
          :key="s"
          class="btn small"
          :disabled="busy"
          @click="songs.setStart(song, s)"
        >
          {{ slotLabel(s) }}
        </button>
      </div>
      <RemoteControl :start="song.start" />
      <div class="slot-map">
        <template v-for="b in 8" :key="b">
          <span class="muted small">{{ b }}</span>
          <button
            v-for="c in map.slice((b - 1) * 32, b * 32)"
            :key="c.slot"
            class="map-cell"
            :class="[c.kind, { fits: c.fits }]"
            :style="{ '--pc': c.color }"
            :title="c.title"
            :aria-label="c.title"
            :disabled="!c.fits || busy"
            @click="songs.setStart(song, c.slot)"
          >
            {{ c.letter }}
          </button>
        </template>
      </div>
      <div class="map-legend muted small">
        <span><i class="map-cell mine" /> This song</span>
        <span><i class="map-cell copy" /> Linked copy outside the song</span>
        <span><i class="map-cell free" /> Factory template, can be used</span>
        <span><i class="map-cell used" /> Kept</span>
      </div>
    </template>
  </section>
</template>
