<script setup lang="ts">
import { computed } from 'vue'
import {
  EFX_RATE_MEANING,
  GLOBAL_SECTION,
  SECTIONS,
  ZONE_MODES,
  field,
  undecodedRels,
  type SectionDef
} from '@shared/mp8/layout'
import { positionOf, soundAt, soundLabel } from '@shared/mp8/sounds'
import ScrubCell from './controls/ScrubCell.vue'
import FieldCell from './controls/FieldCell.vue'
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
  /** Setup-wide per-zone field: key prefix, the zone number is appended. */
  zoneField?: string
}

const both = (id: string, group: string, label: string, key = id): RowDef => ({
  id,
  group,
  label,
  int: key,
  ext: key
})

/** At the top, and can't be folded away. */
const ALWAYS = 'Mix'

const ROWS: RowDef[] = [
  both('volume', ALWAYS, 'Volume (fader)'),
  both('pan', ALWAYS, 'Pan'),
  { id: 'source', group: 'Source', label: 'Sound / program', int: 'sound', ext: 'program' },
  { id: 'channel', group: 'Source', label: 'MIDI channel', ext: 'channel' },
  both('keyLo', 'Range', 'Key low'),
  both('keyHi', 'Range', 'Key high'),
  both('transpose', 'Range', 'Transpose'),
  both('fineTune', 'Range', 'Fine tune'),
  both('efxSw', 'Effect', 'Effect on'),
  { id: 'efxType', group: 'Effect', label: 'Type', int: 'efxType' },
  { id: 'efxRate', group: 'Effect', label: 'Rate (EfR)', int: 'efxRate' },
  both('chorus', 'Effect', 'Depth (EfD)'),
  both('revSw', 'Reverb', 'Reverb on'),
  both('reverb', 'Reverb', 'Depth (RvD)'),
  both('cutoff', 'Tone modify', 'Cutoff'),
  both('attack', 'Tone modify', 'Attack'),
  both('decay', 'Tone modify', 'Decay'),
  both('release', 'Tone modify', 'Release'),
  ...(['A', 'B', 'C', 'D'] as const).flatMap((n): RowDef[] => [
    { id: `ccNum${n}`, group: 'Knobs', label: `Knob ${n} sends`, zoneField: `ccNum${n}` },
    both(`cc${n}`, 'Knobs', `Knob ${n} value`)
  ]),
  both('veloSwType', 'Velocity', 'Velocity switch'),
  both('veloSwValue', 'Velocity', 'Switch value'),
  both('veloComp', 'Velocity', 'Compression'),
  both('veloOffset', 'Velocity', 'Offset'),
  both('solo', 'Solo', 'Solo (mono)'),
  both('soloMode', 'Solo', 'Priority'),
  both('damperSw', 'Pedals & wheels', 'Damper pedal'),
  both('footSw', 'Pedals & wheels', 'Foot switch'),
  both('expSw', 'Pedals & wheels', 'Expression'),
  both('modSw', 'Pedals & wheels', 'Mod wheel'),
  both('benderSw', 'Pedals & wheels', 'Pitch bender'),
  both('bend', 'Pedals & wheels', 'Bend range'),
  { id: 'voicing', group: 'Piano', label: 'Voicing', int: 'voicing' },
  { id: 'damperReso', group: 'Piano', label: 'Damper reso.', int: 'damperReso' },
  { id: 'stringReso', group: 'Piano', label: 'String reso.', int: 'stringReso' },
  { id: 'keyOff', group: 'Piano', label: 'Key-off effect', int: 'keyOff' },
  { id: 'txKeyboard', group: 'MIDI out', label: 'Send notes', ext: 'txKeyboard' },
  { id: 'prgTx', group: 'MIDI out', label: 'Send program', ext: 'prgTx' },
  { id: 'bankTx', group: 'MIDI out', label: 'Send bank', ext: 'bankTx' },
  { id: 'volTx', group: 'MIDI out', label: 'Send volume', ext: 'volTx' },
  { id: 'ccTx', group: 'MIDI out', label: 'Send controllers', ext: 'ccTx' },
  { id: 'bendTx', group: 'MIDI out', label: 'Send bend range', ext: 'bendTx' }
]

const span = computed(() => (ui.parts === 'both' ? 2 : 1))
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

const g = (key: string): number => field(GLOBAL_SECTION, key).rel
const gVal = (key: string): number => rec.value[g(key)]
const gRef = (key: string): number | null => (ref.value ? ref.value[g(key)] : null)

const selectedZone = computed(() => {
  void session.rev
  return gVal('selectedZone')
})

function keyFor(row: RowDef, s: SectionDef): string | undefined {
  return s.kind === 'internal' ? row.int : row.ext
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
const zoneChanged = (row: RowDef, z: number): boolean =>
  !!ref.value && gVal(`${row.zoneField}${z}`) !== gRef(`${row.zoneField}${z}`)
const rowChanged = (row: RowDef): boolean =>
  row.zoneField
    ? [1, 2, 3, 4].some((z) => zoneChanged(row, z))
    : columns.value.some((s) => cellChanged(row, s))

const visibleRows = computed(() => {
  void session.rev
  return ROWS.filter(
    (r) =>
      (r.zoneField || columns.value.some((s) => keyFor(r, s))) && (!ui.diffOnly || rowChanged(r))
  )
})
const groups = computed(() => {
  const out: { name: string; rows: RowDef[]; changed: number }[] = []
  for (const r of visibleRows.value) {
    let grp = out.at(-1)
    if (grp?.name !== r.group) out.push((grp = { name: r.group, rows: [], changed: 0 }))
    grp.rows.push(r)
    if (rowChanged(r)) grp.changed++
  }
  return out
})
const isCollapsed = (name: string): boolean =>
  name !== ALWAYS && !ui.diffOnly && ui.collapsed.includes(name)
function toggleGroup(name: string): void {
  ui.collapsed = isCollapsed(name)
    ? ui.collapsed.filter((n) => n !== name)
    : [...ui.collapsed, name]
}

/** Active MIDI-out zones that share a channel. */
const channelConflicts = computed(() => {
  void session.rev
  const ext = SECTIONS.filter((s) => s.kind === 'external' && isOn(s))
  const counts = new Map<number, number>()
  for (const s of ext) counts.set(val(s, 'channel'), (counts.get(val(s, 'channel')) ?? 0) + 1)
  return new Set(ext.filter((s) => counts.get(val(s, 'channel'))! > 1).map((s) => s.id))
})

const reserved = computed(() => {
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
function setGlobal(key: string, v: number): void {
  session.setField(GLOBAL_SECTION, field(GLOBAL_SECTION, key), v)
}
function selectZone(z: number): void {
  setGlobal('selectedZone', z - 1)
}

function rowHint(row: RowDef, s: SectionDef): string {
  if (row.id !== 'efxRate' || s.kind !== 'internal') return ''
  const t = val(s, 'efxType')
  return EFX_RATE_MEANING[t] ? `For ${field(s, 'efxType').options![t]}: ${EFX_RATE_MEANING[t]}` : ''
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
    `${s.label} · Sound → ${soundLabel(id.bank, id.number)}`,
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
        :style="{ gridColumn: `span ${span}`, '--zc': zoneColor(z) }"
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

    <!-- zone mode + on/off (setup-wide bytes; the section on bytes follow) -->
    <div class="m-label">Mode</div>
    <div
      v-for="z in 4"
      :key="`mode${z}`"
      class="m-zonestate"
      :style="{ gridColumn: `span ${span}`, '--zc': zoneColor(z) }"
    >
      <button
        class="onoff"
        :class="{
          on: gVal(`zoneOn${z}`) === 1,
          changed: gRef(`zoneOn${z}`) !== null && gRef(`zoneOn${z}`) !== gVal(`zoneOn${z}`)
        }"
        :title="
          gVal(`zoneOn${z}`) ? 'Zone on, click to turn it off' : 'Zone off, click to turn it on'
        "
        @click="session.setZone(z, { on: gVal(`zoneOn${z}`) ? 0 : 1 })"
      >
        {{ gVal(`zoneOn${z}`) ? 'ON' : 'OFF' }}
      </button>
      <div class="seg small">
        <button
          v-for="(m, i) in ZONE_MODES"
          :key="m"
          :class="{
            active: gVal(`mode${z}`) === i,
            changed: gRef(`mode${z}`) !== null && gRef(`mode${z}`) === i && gVal(`mode${z}`) !== i
          }"
          :title="
            ['Plays MP8 sounds and sends MIDI', 'Plays MP8 sounds', 'Sends MIDI only'][i] +
            (gRef(`mode${z}`) === i && gVal(`mode${z}`) !== i ? ' (stored value)' : '')
          "
          @click="session.setZone(z, { mode: i })"
        >
          {{ m }}
        </button>
      </div>
    </div>

    <!-- part headers -->
    <div class="m-label m-sub">Part</div>
    <div
      v-for="s in columns"
      :key="`h${s.id}`"
      class="m-sub"
      :class="{ off: !isOn(s) }"
      :style="{ '--zc': zoneColor(s.zone) }"
      :title="isOn(s) ? 'This part plays' : 'This part is silent (zone off or not in its mode)'"
    >
      <span>{{ s.kind === 'internal' ? 'Int' : 'MIDI' }}</span>
    </div>

    <template v-for="grp in groups" :key="grp.name">
      <div v-if="grp.name === ALWAYS" class="m-group">
        {{ grp.name }}
        <span v-if="grp.changed" class="m-group-changed">{{ grp.changed }} changed</span>
      </div>
      <button v-else class="m-group m-toggle" @click="toggleGroup(grp.name)">
        {{ isCollapsed(grp.name) ? '▸' : '▾' }} {{ grp.name }}
        <span v-if="grp.changed" class="m-group-changed">{{ grp.changed }} changed</span>
      </button>
      <template v-if="!isCollapsed(grp.name)">
        <template v-for="row in grp.rows" :key="row.id">
          <div class="m-label">{{ row.label }}</div>
          <!-- setup-wide per-zone field: one cell per zone -->
          <template v-if="row.zoneField">
            <div
              v-for="z in 4"
              :key="`${row.id}${z}`"
              class="m-cell"
              :class="{ changed: zoneChanged(row, z) }"
              :style="{ gridColumn: `span ${span}` }"
            >
              <FieldCell
                :field="field(GLOBAL_SECTION, `${row.zoneField}${z}`)"
                :value="gVal(`${row.zoneField}${z}`)"
                :ref-value="gRef(`${row.zoneField}${z}`)"
                :label="`Zone ${z} ${row.label}`"
                @set="(v) => setGlobal(`${row.zoneField}${z}`, v)"
              />
            </div>
          </template>
          <template v-else>
            <div
              v-for="s in columns"
              :key="`${row.id}${s.id}`"
              class="m-cell"
              :class="{ off: !isOn(s), changed: cellChanged(row, s) }"
              :title="rowHint(row, s) || undefined"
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
                <FieldCell
                  v-else
                  :field="field(s, keyFor(row, s)!)"
                  :value="val(s, keyFor(row, s)!)"
                  :ref-value="refVal(s, keyFor(row, s)!)"
                  :label="`${s.label} · ${row.label}`"
                  :target="`${s.id}:${keyFor(row, s)}`"
                  @set="(v) => set(s, keyFor(row, s)!, v)"
                />
              </template>
              <span v-else class="m-na">·</span>
            </div>
          </template>
        </template>
      </template>
    </template>

    <!-- reserved / undefined bytes (the manual names no parameter for them) -->
    <button class="m-group m-toggle" @click="ui.showUndecoded = !ui.showUndecoded">
      {{ ui.showUndecoded ? '▾' : '▸' }} Reserved bytes ({{ reserved.length }})
      <span class="muted small">marked reserved/undefined in Kawai's data format</span>
    </button>
    <template v-if="ui.showUndecoded">
      <template v-for="u in reserved" :key="`u${u.rel}`">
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
