<script setup lang="ts">
import { computed } from 'vue'
import { GLOBAL_SECTION, SECTIONS, field, undecodedRels } from '@shared/mp8/layout'
import { partValue, sectionOf, type Part } from '@shared/mp8/mirror'
import ScrubCell from './controls/ScrubCell.vue'
import FieldCell from './controls/FieldCell.vue'
import ZoneCell from './ZoneCell.vue'
import { useSession } from '../stores/session'
import { useUi } from '../stores/ui'
import { zoneColor } from '../zoneColors'
import { ALWAYS, ROWS, summarize, type RowDef, type Summary } from '../zoneRows'

/**
 * Four fixed zone columns. Rows and columns stay where they are whatever is switched on: a value
 * that isn't in use leaves its place empty.
 */
const session = useSession()
const ui = useUi()

const PARTS: Part[] = ['int', 'ext']
const ZONES = [1, 2, 3, 4]

const rec = computed(() => {
  void session.rev
  return session.working!
})
const stored = computed(() => session.reference)

const g = (key: string): number => field(GLOBAL_SECTION, key).rel
const gVal = (key: string): number => rec.value[g(key)]
const gRef = (key: string): number | null => (stored.value ? stored.value[g(key)] : null)
const gChanged = (key: string): boolean => !!stored.value && gVal(key) !== gRef(key)
function setGlobal(key: string, v: number): void {
  session.setField(GLOBAL_SECTION, field(GLOBAL_SECTION, key), v)
}

// ------------------------------------------------------------ zone state

/** Whether a zone mode (0 Both, 1 Int, 2 MIDI) includes a part. */
const includes = (mode: number, p: Part): boolean => mode !== (p === 'int' ? 2 : 1)
const zoneOn = (z: number): boolean => gVal(`zoneOn${z}`) === 1
const hasPart = (z: number, p: Part): boolean => includes(gVal(`mode${z}`), p)
const isOnlyPart = (z: number, p: Part): boolean => hasPart(z, p) && gVal(`mode${z}`) !== 0
const partChanged = (z: number, p: Part): boolean =>
  !!stored.value && includes(gRef(`mode${z}`)!, p) !== hasPart(z, p)
function togglePart(z: number, p: Part): void {
  if (isOnlyPart(z, p)) return
  session.setZone(z, { mode: gVal(`mode${z}`) !== 0 ? 0 : p === 'int' ? 2 : 1 })
}

const isOn = (z: number, p: Part): boolean => partValue(rec.value, z, p, 'on') === 1
const shown = (z: number): Part[] => PARTS.filter((p) => ui.showOff || ui.diffOnly || isOn(z, p))

// ------------------------------------------------------------ rows

function rowChanged(row: RowDef): boolean {
  const old = stored.value
  if (!old) return false
  if (row.zoneField) return ZONES.some((z) => gChanged(`${row.zoneField}${z}`))
  return ZONES.some((z) =>
    PARTS.some((p) => {
      const key = row[p]
      if (!key) return false
      const keys =
        key === 'program'
          ? ['program', 'bankMsb', 'bankLsb']
          : key === 'sound'
            ? ['sound', 'soundBank']
            : [key]
      return keys.some((k) => partValue(rec.value, z, p, k) !== partValue(old, z, p, k))
    })
  )
}

const isFolded = (name: string): boolean =>
  !ALWAYS.includes(name) && !ui.diffOnly && ui.collapsed.includes(name)
function toggleGroup(name: string): void {
  ui.collapsed = isFolded(name) ? ui.collapsed.filter((n) => n !== name) : [...ui.collapsed, name]
}

interface Group {
  name: string
  rows: RowDef[]
  changed: number
  /** Per zone, while the group is folded. */
  summary: Summary[] | null
}
const groups = computed(() => {
  const out: Group[] = []
  for (const row of ROWS) {
    const changed = rowChanged(row)
    if (ui.diffOnly && !changed) continue
    let grp = out.at(-1)
    if (grp?.name !== row.group) {
      const summary = isFolded(row.group)
        ? ZONES.map((z) => summarize(rec.value, z, row.group, shown(z)))
        : null
      out.push((grp = { name: row.group, rows: [], changed: 0, summary }))
    }
    grp.rows.push(row)
    if (changed) grp.changed++
  }
  return out
})

// ------------------------------------------------------------ reserved bytes

const reserved = computed(() => {
  const r = rec.value
  const old = stored.value
  const rels = {
    int: new Set(undecodedRels(SECTIONS[0])),
    ext: new Set(undecodedRels(SECTIONS[4]))
  }
  return [...new Set([...rels.int, ...rels.ext])]
    .sort((a, b) => a - b)
    .map((rel) => ({
      rel,
      has: (p: Part) => rels[p].has(rel),
      changed: ZONES.some((z) =>
        PARTS.some((p) => {
          const at = sectionOf(z, p).base + rel
          return rels[p].has(rel) && !!old && old[at] !== r[at]
        })
      )
    }))
    .filter((x) => !ui.diffOnly || x.changed)
})
</script>

<template>
  <div class="matrix">
    <!-- zone headers -->
    <div />
    <div
      v-for="z in ZONES"
      :key="`z${z}`"
      class="m-zone"
      :style="{ '--zc': zoneColor(z) }"
      :class="{ selected: gVal('selectedZone') === z - 1, off: !zoneOn(z) }"
    >
      <button
        class="m-zone-name"
        :aria-pressed="gVal('selectedZone') === z - 1"
        :title="
          gVal('selectedZone') === z - 1
            ? 'Selected zone (its SELECT button is lit)'
            : 'Click to make this the selected zone'
        "
        @click="setGlobal('selectedZone', z - 1)"
      >
        Zone {{ z }}
      </button>
      <button
        class="switch"
        role="switch"
        :aria-checked="zoneOn(z)"
        :aria-label="`Zone ${z}`"
        :class="{ on: zoneOn(z), changed: gChanged(`zoneOn${z}`) }"
        :title="zoneOn(z) ? 'Zone on, click to turn it off' : 'Zone off, click to turn it on'"
        @click="session.setZone(z, { on: zoneOn(z) ? 0 : 1 })"
      />
    </div>

    <!-- what a zone plays; the buttons stand above the halves of the cells -->
    <div class="m-label">Plays</div>
    <div
      v-for="z in ZONES"
      :key="`p${z}`"
      class="m-parts"
      :class="{ off: !zoneOn(z) }"
      :style="{ '--zc': zoneColor(z) }"
    >
      <button
        v-for="p in PARTS"
        :key="p"
        class="part-button"
        :class="{ on: hasPart(z, p), changed: partChanged(z, p), right: p === 'ext' }"
        :aria-pressed="hasPart(z, p)"
        :aria-disabled="isOnlyPart(z, p)"
        :title="
          isOnlyPart(z, p)
            ? 'The only part of this zone. Use the zone switch to turn it off.'
            : p === 'int'
              ? 'Plays MP8 sounds'
              : 'Sends MIDI'
        "
        @click="togglePart(z, p)"
      >
        {{ p === 'int' ? 'INT' : 'MIDI' }}
      </button>
      <button
        class="mirror-button"
        :class="{ on: ui.isMirrored(z) }"
        :aria-pressed="ui.isMirrored(z)"
        :aria-label="`Mirror INT and MIDI of zone ${z}`"
        :disabled="gVal(`mode${z}`) !== 0"
        :title="
          ui.isMirrored(z)
            ? 'Mirrored: one control sets INT and MIDI (Alt+drag for one side). Click to separate them.'
            : 'INT and MIDI are separate. Click to mirror them; values that differ stay as they are.'
        "
        @click="ui.toggleMirror(z)"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1"
          />
          <path v-if="!ui.isMirrored(z)" d="M4 4l16 16" />
        </svg>
      </button>
    </div>

    <template v-for="grp in groups" :key="grp.name">
      <div class="m-line" />
      <template v-if="!ALWAYS.includes(grp.name)">
        <button
          class="m-group"
          :class="{ wide: !grp.summary }"
          :aria-expanded="!grp.summary"
          @click="toggleGroup(grp.name)"
        >
          {{ grp.summary ? '▸' : '▾' }} {{ grp.name }}
          <span v-if="grp.changed" class="m-group-changed" :title="`${grp.changed} changed`">{{
            grp.summary ? `(${grp.changed})` : `${grp.changed} changed`
          }}</span>
        </button>
        <div
          v-for="(s, i) in grp.summary ?? []"
          :key="`s${i}`"
          class="m-summary"
          :title="s.text + (s.differs ? ' (INT and MIDI differ)' : '')"
        >
          <span>{{ s.text }}</span><b v-if="s.differs">≠</b>
        </div>
      </template>
      <template v-if="!grp.summary">
        <template v-for="row in grp.rows" :key="row.id">
          <div class="m-label">{{ row.label }}</div>
          <div
            v-for="z in ZONES"
            :key="`${row.id}${z}`"
            class="m-cell"
            :style="{ '--zc': zoneColor(z) }"
          >
            <!-- the setup is part of the key: nothing carries over to the next one -->
            <ZoneCell
              v-if="!row.zoneField"
              :key="session.currentKey ?? undefined"
              :zone="z"
              :row="row"
            />
            <div
              v-else-if="shown(z).length"
              class="z-part"
              :class="{
                off: !zoneOn(z),
                neutral:
                  !gChanged(`${row.zoneField}${z}`) &&
                  gVal(`${row.zoneField}${z}`) === field(GLOBAL_SECTION, `${row.zoneField}${z}`).def
              }"
            >
              <FieldCell
                :field="field(GLOBAL_SECTION, `${row.zoneField}${z}`)"
                :value="gVal(`${row.zoneField}${z}`)"
                :ref-value="gRef(`${row.zoneField}${z}`)"
                :label="`Zone ${z} ${row.label}`"
                @set="(v) => setGlobal(`${row.zoneField}${z}`, v)"
              />
            </div>
          </div>
        </template>
      </template>
    </template>

    <!-- reserved / undefined bytes (the manual names no parameter for them) -->
    <div class="m-line" />
    <button
      class="m-group wide"
      :aria-expanded="ui.showUndecoded"
      @click="ui.showUndecoded = !ui.showUndecoded"
    >
      {{ ui.showUndecoded ? '▾' : '▸' }} Reserved bytes ({{ reserved.length }})
      <span class="muted small">no parameter in Kawai's data format</span>
    </button>
    <template v-if="ui.showUndecoded">
      <template v-for="u in reserved" :key="`u${u.rel}`">
        <div class="m-label mono">rel {{ u.rel >= 0 ? '+' : '' }}{{ u.rel }}</div>
        <div
          v-for="z in ZONES"
          :key="`u${u.rel}${z}`"
          class="m-cell"
          :style="{ '--zc': zoneColor(z) }"
        >
          <div class="z-cell split">
            <div
              v-for="p in shown(z).filter(u.has)"
              :key="p"
              class="z-part"
              :class="{ off: !isOn(z, p), right: p === 'ext' }"
            >
              <ScrubCell
                :value="rec[sectionOf(z, p).base + u.rel]"
                :min="0"
                :max="127"
                format="raw"
                :ref-value="stored ? stored[sectionOf(z, p).base + u.rel] : null"
                :label="`byte ${sectionOf(z, p).base + u.rel}`"
                @set="(v) => session.setByte(sectionOf(z, p).base + u.rel, v)"
              />
            </div>
          </div>
        </div>
      </template>
    </template>
  </div>
</template>
