<script setup lang="ts">
import { computed } from 'vue'
import { SECTIONS, isBlackKey, noteName, readField } from '@shared/mp8/layout'
import { useSession } from '../stores/session'
import { zoneColor } from '../zoneColors'

const session = useSession()

const LOW = 21
const HIGH = 108
const WHITE_W = 14
const WHITE_H = 70
const BLACK_W = 9
const BLACK_H = 44
const LANE_H = 13
const LABEL_W = 92

function whiteIndex(n: number): number {
  let c = 0
  for (let k = LOW; k < n; k++) if (!isBlackKey(k)) c++
  return c
}
/** Left edge x of key n (black keys straddle the boundary between two whites). */
function keyX(n: number): number {
  return isBlackKey(n) ? whiteIndex(n) * WHITE_W - BLACK_W / 2 : whiteIndex(n) * WHITE_W
}
function keyW(n: number): number {
  return isBlackKey(n) ? BLACK_W : WHITE_W
}

const keys = Array.from({ length: HIGH - LOW + 1 }, (_, i) => LOW + i)
const whites = keys.filter((k) => !isBlackKey(k))
const blacks = keys.filter((k) => isBlackKey(k))
const width = whites.length * WHITE_W

const field = (sectionIdx: number, key: string) =>
  SECTIONS[sectionIdx].fields.find((f) => f.key === key)!

const lanes = computed(() => {
  void session.rev
  const rec = session.working
  const ref = session.reference
  if (!rec) return []
  return SECTIONS.map((s, i) => {
    const lo = readField(rec, s, field(i, 'keyLo'))
    const hi = readField(rec, s, field(i, 'keyHi'))
    const refLo = ref ? readField(ref, s, field(i, 'keyLo')) : lo
    const refHi = ref ? readField(ref, s, field(i, 'keyHi')) : hi
    const x = keyX(lo)
    const on = readField(rec, s, field(i, 'on')) === 1
    const refOn = ref ? readField(ref, s, field(i, 'on')) === 1 : on
    return {
      on,
      id: s.id,
      label: s.label.replace(' · ', ' '),
      kind: s.kind,
      color: zoneColor(s.zone),
      x,
      w: keyX(hi) + keyW(hi) - x,
      text: `${noteName(lo)}–${noteName(hi)}${on ? '' : '  (off)'}`,
      changed: lo !== refLo || hi !== refHi || on !== refOn,
      y: WHITE_H + 10 + i * (LANE_H + 4)
    }
  })
})
const height = WHITE_H + 10 + SECTIONS.length * (LANE_H + 4)
</script>

<template>
  <svg class="keyboard" :viewBox="`${-LABEL_W} 0 ${width + LABEL_W + 4} ${height}`">
    <g>
      <rect
        v-for="k in whites"
        :key="k"
        :x="keyX(k)"
        y="0"
        :width="WHITE_W - 1"
        :height="WHITE_H"
        rx="2"
        class="white"
      />
      <text
        v-for="k in whites.filter((n) => n % 12 === 0)"
        :key="`l${k}`"
        :x="keyX(k) + WHITE_W / 2 - 0.5"
        :y="WHITE_H - 6"
        class="key-label"
      >
        {{ noteName(k) }}
      </text>
      <rect
        v-for="k in blacks"
        :key="k"
        :x="keyX(k)"
        y="0"
        :width="BLACK_W"
        :height="BLACK_H"
        rx="1.5"
        class="black"
      />
    </g>
    <g v-for="lane in lanes" :key="lane.id" :class="{ 'lane-off': !lane.on }">
      <text :x="-8" :y="lane.y + LANE_H - 3" class="lane-label">{{ lane.label }}</text>
      <rect
        :x="lane.x"
        :y="lane.y"
        :width="lane.w"
        :height="LANE_H"
        rx="3"
        :fill="lane.kind === 'internal' ? lane.color : 'transparent'"
        :stroke="lane.color"
        :stroke-width="lane.kind === 'internal' ? 0 : 1.5"
        :stroke-dasharray="lane.kind === 'external' ? '4 2' : undefined"
        :class="{ changed: lane.changed }"
      />
      <text :x="lane.x + 5" :y="lane.y + LANE_H - 3" class="lane-text">
        {{ lane.text }}{{ lane.changed ? '  •' : '' }}
      </text>
    </g>
  </svg>
</template>
