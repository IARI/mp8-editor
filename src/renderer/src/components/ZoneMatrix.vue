<script setup lang="ts">
import { computed } from 'vue'
import { GLOBAL_SECTION, SECTIONS, field, undecodedRels, type SectionDef } from '@shared/mp8/layout'
import { positionOf, soundAt, soundLabel } from '@shared/mp8/sounds'
import ScrubCell from './controls/ScrubCell.vue'
import NoteCell from './controls/NoteCell.vue'
import BendStepper from './controls/BendStepper.vue'
import ChannelCell from './controls/ChannelCell.vue'
import ProgramCell from './controls/ProgramCell.vue'
import { useSession } from '../stores/session'
import { useUi } from '../stores/ui'
import { zoneColor } from '../zoneColors'

const session = useSession()
const ui = useUi()

interface RowDef {
  id: string
  group: string
  label: string
  int?: string
  ext?: string
}

const ROWS: RowDef[] = [
  { id: 'source', group: 'Source', label: 'Sound / program', int: 'sound', ext: 'program' },
  { id: 'channel', group: 'Source', label: 'MIDI channel', ext: 'channel' },
  { id: 'keyLo', group: 'Range', label: 'Key low', int: 'keyLo', ext: 'keyLo' },
  { id: 'keyHi', group: 'Range', label: 'Key high', int: 'keyHi', ext: 'keyHi' },
  { id: 'volume', group: 'Mix', label: 'Volume', int: 'volume', ext: 'volume' },
  { id: 'pan', group: 'Mix', label: 'Pan', int: 'pan', ext: 'pan' },
  { id: 'reverb', group: 'Mix', label: 'Reverb', int: 'reverb', ext: 'reverb' },
  { id: 'chorus', group: 'Mix', label: 'Effect / chorus', int: 'chorus', ext: 'chorus' },
  { id: 'bend', group: 'Control', label: 'Bend range', int: 'bend', ext: 'bend' },
  { id: 'cutoff', group: 'Control', label: 'Cutoff', int: 'cutoff', ext: 'cutoff' },
  { id: 'attack', group: 'Control', label: 'Attack', int: 'attack', ext: 'attack' }
]

const columns = computed(() => {
  const kinds =
    ui.parts === 'both'
      ? ['internal', 'external']
      : ui.parts === 'internal'
        ? ['internal']
        : ['external']
  const out: SectionDef[] = []
  for (let z = 1; z <= 4; z++)
    for (const k of kinds) out.push(SECTIONS.find((s) => s.zone === z && s.kind === k)!)
  return out
})

const rec = computed(() => {
  void session.rev
  return session.working!
})
const ref = computed(() => session.reference)

const at = (s: SectionDef, key: string): number => s.base + field(s, key).rel
const val = (s: SectionDef, key: string): number => rec.value[at(s, key)]
const refVal = (s: SectionDef, key: string): number | null =>
  ref.value ? ref.value[at(s, key)] : null
const isOn = (s: SectionDef): boolean => val(s, 'on') === 1

const selectedZone = computed(() => {
  void session.rev
  return rec.value[field(GLOBAL_SECTION, 'selectedZone').rel]
})

function keyFor(row: RowDef, s: SectionDef): string | undefined {
  return s.kind === 'internal' ? row.int : row.ext
}

type ScrubFormat = 'level' | 'centered' | 'pan' | 'raw'
function scrubFormat(s: SectionDef, row: RowDef): ScrubFormat {
  const f = field(s, keyFor(row, s)!).format
  return f === 'level' || f === 'centered' || f === 'pan' ? f : 'raw'
}

function cellChanged(row: RowDef, s: SectionDef): boolean {
  const k = keyFor(row, s)
  if (!k || !ref.value) return false
  const keys =
    k === 'program'
      ? ['program', 'bankMsb', 'bankLsb']
      : k === 'sound'
        ? ['sound', 'soundBank']
        : [k]
  return keys.some((x) => val(s, x) !== refVal(s, x))
}

const visibleRows = computed(() => {
  void session.rev
  return ROWS.filter(
    (r) =>
      columns.value.some((s) => keyFor(r, s)) &&
      (!ui.diffOnly || columns.value.some((s) => cellChanged(r, s)))
  )
})

/** Active MIDI-out zones that share a channel. */
const channelConflicts = computed(() => {
  void session.rev
  const ext = SECTIONS.filter((s) => s.kind === 'external' && isOn(s))
  const counts = new Map<number, number>()
  for (const s of ext) counts.set(val(s, 'channel'), (counts.get(val(s, 'channel')) ?? 0) + 1)
  return new Set(ext.filter((s) => counts.get(val(s, 'channel'))! > 1).map((s) => s.id))
})

const undecoded = computed(() => {
  void session.rev
  const int = new Set(undecodedRels(SECTIONS[0]))
  const ext = new Set(undecodedRels(SECTIONS[4]))
  const rels = [...new Set([...int, ...ext])].sort((a, b) => a - b)
  return rels
    .map((rel) => ({
      rel,
      has: (s: SectionDef) => (s.kind === 'internal' ? int : ext).has(rel),
      changed: columns.value.some(
        (s) =>
          (s.kind === 'internal' ? int : ext).has(rel) &&
          ref.value &&
          ref.value[s.base + rel] !== rec.value[s.base + rel]
      )
    }))
    .filter((r) => !ui.diffOnly || r.changed)
})

function set(s: SectionDef, key: string, v: number): void {
  session.setField(s, field(s, key), v)
}
function toggle(s: SectionDef): void {
  set(s, 'on', isOn(s) ? 0 : 1)
}
function selectZone(z: number): void {
  session.setField(GLOBAL_SECTION, field(GLOBAL_SECTION, 'selectedZone'), z - 1)
}

// Internal sound: the control works on panel list positions; the record stores bank:number.
function soundPos(s: SectionDef): number {
  return positionOf(val(s, 'soundBank'), val(s, 'sound')) ?? 0
}
function soundRefPos(s: SectionDef): number | null {
  if (!ref.value) return null
  return positionOf(ref.value[at(s, 'soundBank')], ref.value[at(s, 'sound')])
}
function setSound(s: SectionDef, pos: number): void {
  const id = soundAt(pos)
  session.setBytes(
    `${s.label} · Sound → ${pos + 1}`,
    { [at(s, 'soundBank')]: id.bank, [at(s, 'sound')]: id.number },
    `${s.id}:sound`
  )
}
const soundDisplay = (v: number): string => {
  const id = soundAt(v)
  return soundLabel(id.bank, id.number)
}

function setProgram(s: SectionDef, p: { program: number; msb: number; lsb: number }): void {
  session.setBytes(`${s.label} · Program → ${p.program + 1} (${p.msb}:${p.lsb})`, {
    [at(s, 'program')]: p.program,
    [at(s, 'bankMsb')]: p.msb,
    [at(s, 'bankLsb')]: p.lsb
  })
}
const programRef = (s: SectionDef) =>
  ref.value
    ? { program: refVal(s, 'program')!, msb: refVal(s, 'bankMsb')!, lsb: refVal(s, 'bankLsb')! }
    : null

const gridStyle = computed(() => ({
  gridTemplateColumns: `112px repeat(${columns.value.length}, minmax(${ui.parts === 'both' ? 88 : 150}px, 1fr))`
}))
</script>

<template>
  <div class="matrix" :style="gridStyle">
    <!-- zone headers -->
    <div class="m-corner">
      <div class="seg">
        <button :class="{ active: ui.parts === 'both' }" @click="ui.parts = 'both'">Both</button>
        <button :class="{ active: ui.parts === 'internal' }" @click="ui.parts = 'internal'">
          Int
        </button>
        <button :class="{ active: ui.parts === 'external' }" @click="ui.parts = 'external'">
          MIDI
        </button>
      </div>
    </div>
    <template v-for="z in 4" :key="`z${z}`">
      <div
        class="m-zone"
        :style="{ gridColumn: `span ${ui.parts === 'both' ? 2 : 1}`, '--zc': zoneColor(z) }"
        :class="{ selected: selectedZone === z - 1 }"
        :title="
          selectedZone === z - 1
            ? 'Selected zone (its SELECT button is lit)'
            : 'Click to make this the selected zone'
        "
        @click="selectZone(z)"
      >
        Zone {{ z }}
        <span v-if="selectedZone === z - 1" class="sel-mark">selected</span>
      </div>
    </template>

    <!-- part headers with on/off -->
    <div class="m-label m-sub">Part</div>
    <div
      v-for="s in columns"
      :key="`h${s.id}`"
      class="m-sub"
      :class="{ off: !isOn(s) }"
      :style="{ '--zc': zoneColor(s.zone) }"
    >
      <span>{{ s.kind === 'internal' ? 'Int' : 'MIDI' }}</span>
      <button
        class="onoff"
        :class="{
          on: isOn(s),
          changed: refVal(s, 'on') !== null && refVal(s, 'on') !== val(s, 'on')
        }"
        :title="isOn(s) ? 'On, click to mute this part' : 'Off, click to enable this part'"
        @click="toggle(s)"
      >
        {{ isOn(s) ? 'ON' : 'OFF' }}
      </button>
    </div>

    <template v-for="(row, ri) in visibleRows" :key="row.id">
      <div v-if="ri === 0 || visibleRows[ri - 1].group !== row.group" class="m-group">
        {{ row.group }}
      </div>
      <div class="m-label">{{ row.label }}</div>
      <div
        v-for="s in columns"
        :key="`${row.id}${s.id}`"
        class="m-cell"
        :class="{ off: !isOn(s), changed: cellChanged(row, s) }"
      >
        <template v-if="keyFor(row, s)">
          <ScrubCell
            v-if="keyFor(row, s) === 'sound'"
            :value="soundPos(s)"
            :min="0"
            :max="255"
            format="raw"
            :display="soundDisplay"
            :ref-value="soundRefPos(s)"
            :label="`${s.label} sound`"
            @set="(v) => setSound(s, v)"
          />
          <ProgramCell
            v-else-if="keyFor(row, s) === 'program'"
            :program="val(s, 'program')"
            :msb="val(s, 'bankMsb')"
            :lsb="val(s, 'bankLsb')"
            :ref-value="programRef(s)"
            @set="(p) => setProgram(s, p)"
          />
          <ChannelCell
            v-else-if="keyFor(row, s) === 'channel'"
            :value="val(s, 'channel')"
            :ref-value="refVal(s, 'channel')"
            :conflict="channelConflicts.has(s.id)"
            @set="(v) => set(s, 'channel', v)"
          />
          <NoteCell
            v-else-if="field(s, keyFor(row, s)!).format === 'note'"
            :value="val(s, keyFor(row, s)!)"
            :ref-value="refVal(s, keyFor(row, s)!)"
            :target="`${s.id}:${keyFor(row, s)}`"
            @set="(v) => set(s, keyFor(row, s)!, v)"
          />
          <BendStepper
            v-else-if="field(s, keyFor(row, s)!).format === 'bend'"
            :value="val(s, 'bend')"
            :ref-value="refVal(s, 'bend')"
            @set="(v) => set(s, 'bend', v)"
          />
          <ScrubCell
            v-else
            :value="val(s, keyFor(row, s)!)"
            :min="field(s, keyFor(row, s)!).min"
            :max="field(s, keyFor(row, s)!).max"
            :format="scrubFormat(s, row)"
            :def="field(s, keyFor(row, s)!).def"
            :ref-value="refVal(s, keyFor(row, s)!)"
            :label="`${s.label} ${row.label}`"
            @set="(v) => set(s, keyFor(row, s)!, v)"
          />
        </template>
        <span v-else class="m-na">·</span>
      </div>
    </template>

    <!-- undecoded bytes, side by side per zone so patterns stand out -->
    <button class="m-group m-toggle" @click="ui.showUndecoded = !ui.showUndecoded">
      {{ ui.showUndecoded ? '▾' : '▸' }} Undecoded bytes ({{ undecoded.length }})
      <span class="muted small">raw values at the same relative offset in each part</span>
    </button>
    <template v-if="ui.showUndecoded">
      <template v-for="u in undecoded" :key="`u${u.rel}`">
        <div class="m-label mono">rel {{ u.rel >= 0 ? '+' : '' }}{{ u.rel }}</div>
        <div
          v-for="s in columns"
          :key="`u${u.rel}${s.id}`"
          class="m-cell"
          :class="{ off: !isOn(s) }"
        >
          <ScrubCell
            v-if="u.has(s)"
            :value="rec[s.base + u.rel]"
            :min="0"
            :max="127"
            format="raw"
            :ref-value="ref ? ref[s.base + u.rel] : null"
            :label="`byte ${s.base + u.rel}`"
            @set="(v) => session.setByte(s.base + u.rel, v)"
          />
          <span v-else class="m-na">·</span>
        </div>
      </template>
    </template>
  </div>
</template>
