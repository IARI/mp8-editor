<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { useElementSize } from '@vueuse/core'
import {
  GLOBAL_SECTION,
  SECTIONS,
  field,
  isBlackKey,
  noteName,
  type SectionDef
} from '@shared/mp8/layout'
import { useNotes } from '../stores/notes'
import { useSession } from '../stores/session'
import { useUi } from '../stores/ui'
import { zoneColor } from '../zoneColors'

/**
 * Interactive key-range map: one lane per zone. Drag a range's ends to change low/high, drag its
 * middle to move it. A mirrored zone has one bar while its internal and MIDI-out ranges match,
 * otherwise internal is on top (filled) and MIDI out below (outlined).
 */
const session = useSession()
const ui = useUi()
const notes = useNotes()

const LOW = 21
const HIGH = 108
const LABEL_W = 78
const KEYS_H = 50
const BLACK_H = 31
const LANE_H = 28
const BAR_H = 11
const GAP = 8
const EDGE = 7

const el = ref<HTMLElement | null>(null)
const { width: boxW } = useElementSize(el)
const width = computed(() => Math.max(600, boxW.value))
const whiteCount = 52
const whiteW = computed(() => (width.value - LABEL_W - 4) / whiteCount)
const blackW = computed(() => whiteW.value * 0.62)

const whiteIndex: number[] = []
{
  let c = 0
  for (let n = 0; n <= 127; n++) {
    whiteIndex[n] = c
    if (n >= LOW && !isBlackKey(n)) c++
  }
}
const keyX = (n: number): number =>
  LABEL_W +
  (isBlackKey(n) ? whiteIndex[n] * whiteW.value - blackW.value / 2 : whiteIndex[n] * whiteW.value)
const keyW = (n: number): number => (isBlackKey(n) ? blackW.value : whiteW.value)

const allKeys = Array.from({ length: HIGH - LOW + 1 }, (_, i) => LOW + i)
const whites = allKeys.filter((k) => !isBlackKey(k))
const blacks = allKeys.filter((k) => isBlackKey(k))

/** Note under an x coordinate (y decides whether black keys can be hit). */
function noteAt(x: number, y = KEYS_H): number {
  if (y < BLACK_H) for (const b of blacks) if (x >= keyX(b) && x < keyX(b) + blackW.value) return b
  const wi = Math.floor((x - LABEL_W) / whiteW.value)
  const n = whites[Math.max(0, Math.min(whites.length - 1, wi))]
  return n
}

const height = KEYS_H + GAP + 4 * LANE_H + 4

/** A zone whose parts are dragged one by one; they must not join on the way. */
const apart = ref<number | null>(null)

const rec = computed(() => {
  void session.rev
  return session.working!
})

const at = (s: SectionDef, k: string): number => s.base + field(s, k).rel
const get = (r: Uint8Array, s: SectionDef, k: string): number => r[at(s, k)]

const selectedZone = computed(() => {
  void session.rev
  return rec.value[field(GLOBAL_SECTION, 'selectedZone').rel]
})

/** Ranges can reach past the keyboard (0-127); draw them to its edge. */
const cl = (n: number): number => Math.max(LOW, Math.min(HIGH, n))

const lanes = computed(() => {
  const r = rec.value
  const ref = session.reference
  return [1, 2, 3, 4].map((z) => {
    const y = KEYS_H + GAP + (z - 1) * LANE_H
    const own = SECTIONS.filter((s) => s.zone === z)
    const joined =
      ui.isMirrored(z) &&
      apart.value !== z &&
      ['on', 'keyLo', 'keyHi'].every((k) => get(r, own[0], k) === get(r, own[1], k))
    const visible = own.filter((s) => ui.showOff || get(r, s, 'on') === 1)
    const shown = joined ? visible.slice(0, 1) : visible
    const parts = shown.map((s) => {
      const sections = joined ? own : [s]
      const lo = get(r, s, 'keyLo')
      const hi = get(r, s, 'keyHi')
      const on = get(r, s, 'on') === 1
      // The stored range; for a shared bar that of the part that changed.
      const differs = (x: SectionDef): boolean =>
        !!ref && (get(ref, x, 'keyLo') !== lo || get(ref, x, 'keyHi') !== hi)
      const from = sections.find(differs) ?? s
      const refLo = ref ? get(ref, from, 'keyLo') : lo
      const refHi = ref ? get(ref, from, 'keyHi') : hi
      const alone = shown.length === 1
      const by = alone || s.kind === 'internal' ? y + 2 : y + 3 + BAR_H
      return {
        s,
        sections,
        h: alone ? 2 * BAR_H + 1 : BAR_H,
        name: joined ? 'INT + MIDI' : s.kind === 'internal' ? 'INT' : 'MIDI',
        lo,
        hi,
        on,
        y: by,
        x: keyX(cl(lo)),
        w: keyX(cl(hi)) + keyW(cl(hi)) - keyX(cl(lo)),
        changed: lo !== refLo || hi !== refHi,
        ghost:
          lo !== refLo || hi !== refHi
            ? { x: keyX(cl(refLo)), w: keyX(cl(refHi)) + keyW(cl(refHi)) - keyX(cl(refLo)) }
            : null,
        text: `${noteName(lo)}–${noteName(hi)}`
      }
    })
    return { z, y, color: zoneColor(z), parts }
  })
})

// ------------------------------------------------------------ dragging

interface Drag {
  zone: number
  sections: SectionDef[]
  mode: 'lo' | 'hi' | 'move'
  startNote: number
  lo: number
  hi: number
  id: number
}
let drag: Drag | null = null
const hoverNote = ref<number | null>(null)
const dragging = ref<{ zone: number; text: string; x: number } | null>(null)

function svgPoint(e: PointerEvent): { x: number; y: number } {
  const r = (e.currentTarget as SVGElement).closest('svg')!.getBoundingClientRect()
  return { x: e.clientX - r.left, y: e.clientY - r.top }
}

type Bar = (typeof lanes.value)[number]['parts'][number]

function onBarDown(e: PointerEvent, zone: number, bar: Bar): void {
  const { x, w, lo, hi } = bar
  if (e.button !== 0) return
  e.stopPropagation()
  const p = svgPoint(e)
  const mode = p.x - x < EDGE ? 'lo' : x + w - p.x < EDGE ? 'hi' : 'move'
  // Alt takes one part out of a shared bar: internal in the upper half, MIDI out in the lower.
  const sections =
    e.altKey && bar.sections.length === 2
      ? [bar.sections[p.y > bar.y + bar.h / 2 ? 1 : 0]]
      : bar.sections
  if (sections.length === 1) apart.value = zone
  drag = {
    zone,
    sections,
    mode,
    startNote: noteAt(p.x),
    lo,
    hi,
    id: e.pointerId
  }
  ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
}

function onMove(e: PointerEvent): void {
  const p = svgPoint(e)
  hoverNote.value = p.y < KEYS_H ? noteAt(p.x, p.y) : null
  if (playingWith === e.pointerId) playAt(p)
  if (!drag) return
  const n = noteAt(p.x)
  let lo = drag.lo
  let hi = drag.hi
  if (drag.mode === 'lo') lo = Math.min(n, hi)
  else if (drag.mode === 'hi') hi = Math.max(n, lo)
  else {
    // Ranges may extend past the 88 keys (0-127); never shift them by clamping alone.
    const minD = Math.min(0, LOW - drag.lo)
    const maxD = Math.max(0, HIGH - drag.hi)
    const d = Math.max(minD, Math.min(maxD, n - drag.startNote))
    lo = drag.lo + d
    hi = drag.hi + d
  }
  const values: Record<number, number> = {}
  for (const s of drag.sections) {
    values[at(s, 'keyLo')] = lo
    values[at(s, 'keyHi')] = hi
  }
  const what = drag.sections.length > 1 ? `Zone ${drag.zone}` : drag.sections[0].label
  session.setBytes(
    `${what} · Range → ${noteName(lo)}–${noteName(hi)}`,
    values,
    `kb:${drag.zone}:${drag.mode}`
  )
  dragging.value = { zone: drag.zone, text: `${noteName(lo)}–${noteName(hi)}`, x: p.x }
}

function onUp(): void {
  stopPlaying()
  drag = null
  apart.value = null
  dragging.value = null
}

function onKeyClick(e: PointerEvent): void {
  const p = svgPoint(e)
  if (e.button !== 0 || p.y > KEYS_H) return
  if (ui.noteTarget) return ui.noteTarget.set(noteAt(p.x, p.y))
  if (notes.why) return
  playingWith = e.pointerId
  ;(e.currentTarget as Element).closest('svg')!.setPointerCapture(e.pointerId)
  playAt(p)
}

// ------------------------------------------------------------ playing the MP8

/** The pointer that plays; it glides over the keys while its button is down. */
let playingWith: number | null = null
const SOFT = 25

/** Softer at the back of a key, louder at the front, as the lever is longer there. */
function playAt({ x, y }: { x: number; y: number }): void {
  if (y < 0 || y >= KEYS_H || x < LABEL_W || x > LABEL_W + whiteCount * whiteW.value)
    return void notes.release()
  const note = noteAt(x, y)
  const depth = y / (isBlackKey(note) ? BLACK_H : KEYS_H)
  notes.press(note, Math.round(SOFT + Math.min(1, depth) * (127 - SOFT)))
}
function stopPlaying(): void {
  playingWith = null
  void notes.release()
}
onUnmounted(stopPlaying)

const keyState = (k: number): Record<string, boolean> => ({
  hover: hoverNote.value === k,
  playing: ui.playing.has(k),
  pressed: notes.sounding?.note === k
})
const playHint = computed(() =>
  ui.noteTarget
    ? 'Click a key to set the note'
    : notes.why
      ? {
          'not connected': 'Connect the MP8 to play it from here',
          updating: 'The MP8 is being updated',
          busy: 'Wait until the transfer with the MP8 is done'
        }[notes.why]
      : 'Plays the MP8 with its current setup. Lower on a key is louder; hold and slide to glide'
)

function selectZone(z: number): void {
  session.setField(GLOBAL_SECTION, field(GLOBAL_SECTION, 'selectedZone'), z - 1)
}
/** Double-click a bar: flips what it stands for by changing the zone's mode / on state. */
function toggle(bar: Bar): void {
  const s = bar.s
  if (bar.sections.length === 2) return session.setZone(s.zone, { on: bar.on ? 0 : 1 })
  const int = SECTIONS[s.zone - 1]
  const ext = SECTIONS[s.zone + 3]
  let i = get(rec.value, int, 'on') === 1
  let x = get(rec.value, ext, 'on') === 1
  if (s.kind === 'internal') i = !i
  else x = !x
  if (!i && !x) session.setZone(s.zone, { on: 0 })
  else session.setZone(s.zone, { on: 1, mode: i && x ? 0 : i ? 1 : 2 })
}

const cursor = (e: PointerEvent, x: number, w: number): void => {
  const p = svgPoint(e)
  const t = e.currentTarget as SVGElement
  t.style.cursor = p.x - x < EDGE || x + w - p.x < EDGE ? 'ew-resize' : 'grab'
}
</script>

<template>
  <div ref="el" class="keymap" :class="{ learning: !!ui.noteTarget }">
    <svg
      :width="width"
      :height="height"
      @pointermove="onMove"
      @pointerup="onUp"
      @pointercancel="onUp"
      @lostpointercapture="onUp"
      @pointerleave="hoverNote = null"
    >
      <!-- keys -->
      <g :class="{ mute: notes.why && !ui.noteTarget }" @pointerdown="onKeyClick">
        <title>{{ playHint }}</title>
        <rect
          v-for="k in whites"
          :key="k"
          :x="keyX(k)"
          y="0"
          :width="whiteW - 1"
          :height="KEYS_H"
          rx="2"
          class="white"
          :class="keyState(k)"
        />
        <text
          v-for="k in whites.filter((n) => n % 12 === 0)"
          :key="`l${k}`"
          :x="keyX(k) + whiteW / 2"
          :y="KEYS_H - 5"
          class="key-label"
        >
          {{ noteName(k) }}
        </text>
        <rect
          v-for="k in blacks"
          :key="k"
          :x="keyX(k)"
          y="0"
          :width="blackW"
          :height="BLACK_H"
          rx="1.5"
          class="black"
          :class="keyState(k)"
        />
      </g>
      <text v-if="hoverNote !== null" :x="4" :y="16" class="hover-note">
        {{ noteName(hoverNote) }}
      </text>
      <text v-if="ui.noteTarget" :x="4" :y="34" class="learn-hint">click / play</text>
      <text v-else-if="notes.why" :x="4" :y="34" class="play-hint">{{ notes.why }}</text>
      <text v-else-if="notes.error" :x="4" :y="34" class="play-hint bad">
        <title>{{ notes.error }}</title>
        not played
      </text>
      <text v-else-if="notes.sounding" :x="4" :y="34" class="play-hint">
        velocity {{ notes.sounding.velocity }}
      </text>

      <!-- lanes -->
      <g v-for="lane in lanes" :key="lane.z">
        <rect
          :x="0"
          :y="lane.y"
          :width="width"
          :height="LANE_H"
          class="lane-bg"
          :class="{ selected: selectedZone === lane.z - 1 }"
        />
        <text
          :x="8"
          :y="lane.y + LANE_H / 2 + 4"
          class="lane-label"
          :fill="lane.color"
          @click="selectZone(lane.z)"
        >
          Zone {{ lane.z }}
        </text>
        <text
          :x="LABEL_W - 18"
          :y="lane.y + LANE_H / 2 + 5"
          class="link-icon"
          :class="{ on: ui.isMirrored(lane.z) }"
          @click="ui.toggleMirror(lane.z)"
        >
          <title>
            {{
              ui.isMirrored(lane.z)
                ? 'Mirrored: INT and MIDI are edited together while they match (Alt+drag for one of them)'
                : 'INT and MIDI are edited separately'
            }}
          </title>
          ⛓
        </text>
        <g v-for="p in lane.parts" :key="p.s.id" :class="{ 'part-off': !p.on }">
          <rect
            v-if="p.ghost"
            :x="p.ghost.x"
            :y="p.y"
            :width="p.ghost.w"
            :height="p.h"
            rx="3"
            class="ghost"
          />
          <rect
            :x="p.x"
            :y="p.y"
            :width="Math.max(p.w, 4)"
            :height="p.h"
            rx="3"
            class="bar"
            :fill="p.s.kind === 'internal' ? lane.color : 'transparent'"
            :stroke="lane.color"
            :stroke-width="p.s.kind === 'internal' ? 0 : 1.5"
            :stroke-dasharray="p.s.kind === 'external' ? '4 2' : undefined"
            @pointerdown="(e) => onBarDown(e, lane.z, p)"
            @pointermove="(e) => cursor(e, p.x, p.w)"
            @dblclick="toggle(p)"
          >
            <title>
              Zone {{ lane.z }} {{ p.name }} {{ p.text }}{{ p.on ? '' : ' (off)' }}. Drag the ends
              or the middle; double-click toggles on/off.
            </title>
          </rect>
          <rect :x="p.x" :y="p.y" :width="3" :height="p.h" class="handle" :fill="lane.color" />
          <rect
            :x="p.x + p.w - 3"
            :y="p.y"
            :width="3"
            :height="p.h"
            class="handle"
            :fill="lane.color"
          />
          <text :x="p.x + 6" :y="p.y + p.h / 2 + 3.5" class="bar-text">
            {{ p.name }} {{ p.text }}{{ p.on ? '' : ' · off' }}
          </text>
        </g>
      </g>
    </svg>
    <div v-if="dragging" class="drag-tip" :style="{ left: dragging.x + 'px' }">
      {{ dragging.text }}
    </div>
  </div>
</template>
