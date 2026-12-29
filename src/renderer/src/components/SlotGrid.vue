<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { slotLabel } from '@shared/mp8/sysex'
import { pedalTarget } from '@shared/mp8/pedal'
import { MODES } from '../arrangeModes'
import { useArrange, type ArrangeMode } from '../stores/arrange'
import { useFollow } from '../stores/follow'
import { useSession } from '../stores/session'
import { useUi } from '../stores/ui'
import DropCard from './DropCard.vue'

const session = useSession()
const ui = useUi()
const follow = useFollow()
const arrange = useArrange()
const bank = ref(1)
const bankOf = (slot: number): number => Math.floor(slot / 32) + 1

/** The slot that was opened; for a linked setup any of its copies. */
const activeIndex = computed(() => {
  const { openedSlot, current } = session
  if (
    openedSlot !== null &&
    current?.slot != null &&
    session.canonical(openedSlot) === current.slot
  )
    return openedSlot
  return current?.slot ?? session.referenceIndex
})
watch(activeIndex, (i) => {
  if (i !== null && i !== undefined) bank.value = bankOf(i)
})

/** Set while a linked setup is open: all its copies light up. */
const activeSetup = computed(() => session.linked?.id)
function open(index: number): void {
  ui.songId = null
  follow.openSlot(index)
}

const bankPending = computed(() => {
  const counts = Array(9).fill(0)
  for (const s of session.pendingSlots) counts[bankOf(s)]++
  return counts
})

// ---------------------------------------------------------------- dragging

/**
 * A setup on its way to another slot: held with the mouse button, or picked up (with the keyboard
 * or the buttons below the grid) and dropped by a click or Enter.
 */
interface Drag {
  from: number
  mode: ArrangeMode
  to: number | null
  picked: boolean
  x: number
  y: number
}
const drag = ref<Drag | null>(null)
const area = ref<HTMLElement | null>(null)
/** Moving less than this is a click. */
const THRESHOLD = 5
const DWELL_MS = 450

let start: { from: number; x: number; y: number; id: number } | null = null
/** Swallows the click that the browser makes out of a finished drag. */
let ignoreClick = false

const modeOf = (e: { shiftKey: boolean; ctrlKey: boolean }): ArrangeMode =>
  e.ctrlKey ? 'pedal' : e.shiftKey ? 'copy' : 'swap'

let listening = new AbortController()
function listen(on: boolean): void {
  listening.abort()
  if (!on) return
  listening = new AbortController()
  const { signal } = listening
  window.addEventListener('pointermove', onMove, { signal })
  window.addEventListener('pointerup', onUp, { signal })
  window.addEventListener('pointercancel', cancel, { signal })
  window.addEventListener('blur', cancel, { signal })
  window.addEventListener('keydown', onDragKey, { signal, capture: true })
  window.addEventListener('keyup', onDragKey, { signal, capture: true })
}

function onDown(e: PointerEvent, from: number): void {
  if (e.button !== 0 || drag.value || arrange.asking) return
  ignoreClick = false
  start = { from, x: e.clientX, y: e.clientY, id: e.pointerId }
  listen(true)
}

function onMove(e: PointerEvent): void {
  if (drag.value?.picked) return point(e.clientX, e.clientY)
  if (!start || e.pointerId !== start.id) return
  if (!drag.value) {
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) < THRESHOLD) return
    arrange.feedback = null
    drag.value = { from: start.from, mode: modeOf(e), to: null, picked: false, x: 0, y: 0 }
    // Keeps the events coming outside of the window, too.
    area.value?.setPointerCapture(e.pointerId)
  }
  drag.value.mode = modeOf(e)
  point(e.clientX, e.clientY)
}

/** What is under the pointer. A bank button switches to its bank after a moment. */
function point(x: number, y: number): void {
  const d = drag.value
  if (!d) return
  d.x = x
  d.y = y
  const hit = document.elementFromPoint(x, y)
  const slot = hit?.closest<HTMLElement>('[data-slot]')?.dataset.slot
  d.to = slot === undefined ? null : Number(slot)
  const over = Number(hit?.closest<HTMLElement>('[data-bank]')?.dataset.bank ?? 0)
  dwellOn(!d.picked && over !== bank.value ? over : 0)
}
const dwell = ref(0)
let dwellTimer: ReturnType<typeof setTimeout> | undefined
function dwellOn(b: number): void {
  if (b === dwell.value) return
  clearTimeout(dwellTimer)
  dwell.value = b
  if (b)
    dwellTimer = setTimeout(() => {
      bank.value = b
      dwell.value = 0
    }, DWELL_MS)
}

function onUp(e: PointerEvent): void {
  if (drag.value?.picked || (start && e.pointerId !== start.id)) return
  const d = drag.value
  if (d) {
    d.mode = modeOf(e)
    ignoreClick = true
    setTimeout(() => (ignoreClick = false))
  }
  finish()
  if (d && d.to !== null) drop(d.mode, d.from, d.to)
}

function finish(): void {
  listen(false)
  dwellOn(0)
  start = null
  drag.value = null
}
function cancel(): void {
  const d = drag.value
  if (d && !d.picked) {
    // The button is still down; its click must not open anything.
    ignoreClick = true
    window.addEventListener('pointerup', () => setTimeout(() => (ignoreClick = false)), {
      once: true
    })
  }
  finish()
  if (d?.picked) focusSlot(d.from)
}

function drop(mode: ArrangeMode, from: number, to: number): void {
  arrange.drop(mode, from, to)
  // The open setup may have moved to another bank. Stay where the user dropped it.
  void nextTick(() => (bank.value = bankOf(to)))
}

function onDragKey(e: KeyboardEvent): void {
  const d = drag.value
  if (!d) return
  if (e.type === 'keydown' && e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    return cancel()
  }
  if (d.picked) return
  d.mode = modeOf(e)
  // Undo and the like would change the setups under the pointer.
  e.preventDefault()
  e.stopPropagation()
}

// ---------------------------------------------------------------- without dragging

/** Picks a setup up; the next click on a slot, or Enter, drops it. */
function pick(from: number, mode: ArrangeMode): void {
  if (drag.value) {
    drag.value.mode = mode
    return
  }
  arrange.feedback = null
  arrange.answer(false)
  drag.value = { from, mode, to: null, picked: true, x: 0, y: 0 }
  listen(true)
  focusSlot(from)
}

function focusSlot(slot: number): void {
  bank.value = bankOf(slot)
  void nextTick(() => {
    const cell = area.value?.querySelector<HTMLElement>(`[data-slot="${slot}"]`)
    cell?.focus()
    const d = drag.value
    if (!cell || !d?.picked) return
    const r = cell.getBoundingClientRect()
    d.to = slot === d.from ? null : slot
    d.x = r.left + r.width / 2
    d.y = r.bottom - 12
  })
}

const STEPS: Record<string, number> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -4,
  ArrowDown: 4,
  PageUp: -32,
  PageDown: 32
}
function onCellKey(e: KeyboardEvent, slot: number): void {
  if (e.ctrlKey || e.metaKey || e.altKey) return
  const step = STEPS[e.key]
  const mode = (Object.keys(MODES) as ArrangeMode[]).find(
    (m) => MODES[m].letter.toLowerCase() === e.key.toLowerCase()
  )
  if (step === undefined && !mode) return
  e.preventDefault()
  if (mode) pick(slot, mode)
  else if (slot + step >= 0 && slot + step < 256) focusSlot(slot + step)
}

function onClick(slot: number): void {
  if (ignoreClick) return
  const d = drag.value
  if (!d) return open(slot)
  if (!d.picked) return
  finish()
  drop(d.mode, d.from, slot)
}

watch([drag, () => arrange.asking], ([d, asking]) => (ui.arranging = !!d || !!asking))
onUnmounted(() => {
  finish()
  ui.arranging = false
})

// ---------------------------------------------------------------- preview

/** What a drop on each visible slot would do. */
const plans = computed(() => {
  const d = drag.value
  if (!d) return null
  return planAll(d.mode, d.from, bank.value)
})
function planAll(mode: ArrangeMode, from: number, b: number) {
  return Array.from({ length: 32 }, (_, i) => arrange.plan(mode, from, (b - 1) * 32 + i))
}
const active = computed(() => {
  const to = drag.value?.to
  return arrange.asking ?? (to == null ? null : (plans.value?.[to % 32] ?? null))
})
const mode = computed(() => drag.value?.mode ?? arrange.asking?.mode)
const source = computed(() => drag.value?.from ?? arrange.asking?.from)

/** rows = setup number 1-8, columns = variation A-D */
const rows = computed(() => {
  const p = active.value
  const works = p?.status === 'ok' || p?.status === 'confirm'
  return Array.from({ length: 8 }, (_, n) =>
    Array.from({ length: 4 }, (_, v) => {
      const index = (bank.value - 1) * 32 + n * 4 + v
      const name = session.slotNames[index] ?? ''
      const place = session.layout.get(index)
      const after = works ? p.names.get(index) : undefined
      const to = p?.to === index
      return {
        index,
        name: after ?? name,
        pending: session.pendingSlots.has(index),
        // Same data as a part of a song, but outside of it.
        linked: after === undefined && !!place && !place.song ? place.setup : null,
        song: after === undefined ? !!place?.song : p!.songSlots.has(index),
        status: plans.value?.[index % 32].status,
        source: source.value === index,
        to,
        // Its content changes with the drop.
        next: works && p.mode !== 'pedal' && p.names.has(index),
        extra: works && p.extra.includes(index),
        sign: !to
          ? ''
          : p.status === 'blocked'
            ? '⊘'
            : p.status === 'confirm'
              ? '!'
              : MODES[p.mode].icon,
        done: arrange.feedback?.slots.includes(index),
        copy: !!activeSetup.value && place?.setup === activeSetup.value
      }
    })
  )
})

function title(cell: {
  index: number
  name: string
  song: boolean
  linked: string | null
  pending: boolean
}): string {
  if (mode.value) return ''
  const partner = [...session.layout].find(([, p]) => p.song && p.setup === cell.linked)?.[0]
  const more = [
    partner !== undefined && `linked with ${slotLabel(partner)}: always the same setup`,
    cell.song && 'part of a pedal song',
    cell.pending && 'changed, not written yet'
  ].filter(Boolean)
  return `${slotLabel(cell.index)}  ${cell.name}${more.length ? `  (${more.join(', ')})` : ''}
Drag to swap, with Shift to duplicate, with Ctrl to set where the pedal goes (keys: M, C, P)`
}

// ---------------------------------------------------------------- pedal arrows

interface Arrow {
  d: string
  kind: 'new' | 'old' | 'back'
}
const arrows = ref<Arrow[]>([])

/** The middle of a slot, or of its bank button if another bank is shown. */
function spot(slot: number): { x: number; y: number; w: number; h: number } | null {
  const box = area.value?.getBoundingClientRect()
  const el =
    area.value?.querySelector(`[data-slot="${slot}"]`) ??
    area.value?.querySelector(`[data-bank="${bankOf(slot)}"]`)
  if (!box || !el) return null
  const r = el.getBoundingClientRect()
  return {
    x: r.left - box.left + r.width / 2,
    y: r.top - box.top + r.height / 2,
    w: r.width,
    h: r.height
  }
}
/** A bent line that ends just inside the target, so its name stays readable. */
function route(
  a: { x: number; y: number },
  b: { x: number; y: number; w: number; h: number }
): string {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const length = Math.hypot(dx, dy) || 1
  const edge = Math.min(b.w / 2 / (Math.abs(dx) || 1e-6), b.h / 2 / (Math.abs(dy) || 1e-6))
  const inside = Math.max(0, 1 - edge + (b.w ? 9 / length : 0))
  const end = { x: a.x + dx * inside, y: a.y + dy * inside }
  const bend = Math.min(26, length * 0.25)
  const mid = { x: (a.x + end.x) / 2, y: (a.y + end.y) / 2 }
  return `M${a.x} ${a.y}Q${mid.x + (dy / length) * bend} ${mid.y - (dx / length) * bend} ${end.x} ${end.y}`
}
function drawArrows(): void {
  const d = drag.value
  const from = d?.mode === 'pedal' ? spot(d.from) : null
  arrows.value = []
  if (!d || !from || !area.value || active.value?.status === 'blocked') return
  const old = pedalTarget(session.recordAt(d.from))
  const oldSpot = old !== null && old !== d.from && old !== d.to ? spot(old) : null
  if (oldSpot) arrows.value.push({ d: route(from, oldSpot), kind: 'old' })
  if (d.to === d.from) return
  const box = area.value.getBoundingClientRect()
  const to = d.to === null ? { x: d.x - box.left, y: d.y - box.top, w: 0, h: 0 } : spot(d.to)
  if (!to || (d.picked && d.to === null)) return
  if (old !== null && old === d.to) arrows.value.push({ d: route(from, to), kind: 'old' })
  else arrows.value.push({ d: route(from, to), kind: 'new' })
  if (d.to !== null && pedalTarget(session.recordAt(d.to)) === d.from)
    arrows.value.push({ d: route(to, { ...from, w: 34, h: 22 }), kind: 'back' })
}
watch([drag, bank], drawArrows, { deep: true, flush: 'post' })

// ---------------------------------------------------------------- question and result

const dialogAt = ref({ left: '0px', top: '0px' })
const no = ref<HTMLButtonElement | null>(null)
watch(
  () => arrange.asking,
  async (p) => {
    if (!p) return
    await nextTick()
    const r = area.value?.querySelector(`[data-slot="${p.to}"]`)?.getBoundingClientRect()
    if (r)
      dialogAt.value = {
        left: `${Math.max(8, r.left)}px`,
        top: `${Math.min(r.bottom + 8, window.innerHeight - 190)}px`
      }
    // Not the button that overwrites: Enter may still be down.
    no.value?.focus()
  }
)
function answer(yes: boolean): void {
  const p = arrange.asking
  arrange.answer(yes)
  if (p && !arrange.asking) focusSlot(p.to)
}

const SHOW_MS = 9000
let hide: ReturnType<typeof setTimeout> | undefined
watch(
  () => arrange.feedback,
  (f) => {
    clearTimeout(hide)
    if (f) hide = setTimeout(() => (arrange.feedback = null), SHOW_MS)
  }
)
// Undone, or something else was edited since.
watch(
  () => session.undoStack.at(-1)?.id,
  (id) => {
    const f = arrange.feedback
    if (f?.command !== undefined && f.command !== id) arrange.feedback = null
  },
  { flush: 'post' }
)
const spoken = computed(() => {
  const d = drag.value
  if (d?.picked) {
    const p = active.value
    return p
      ? `${slotLabel(p.to)}: ${p.title}. ${p.notes.join('. ')}`
      : MODES[d.mode].start(session.slotNames[d.from])
  }
  return arrange.feedback?.text ?? ''
})
</script>

<template>
  <section class="panel slots">
    <div class="panel-head">
      <h3>Stored setups</h3>
      <button class="link small" title="Ctrl+P" @click="ui.dialog = 'quickOpen'">
        Find… <kbd>Ctrl+P</kbd>
      </button>
    </div>

    <p v-if="!session.stored" class="muted small">
      Do a <b>Dump All Setup</b> on the MP8 (or click <b>Receive…</b>) to see all 256 setups here.
    </p>

    <template v-else>
      <div
        ref="area"
        class="slot-area"
        :class="[
          mode && `arranging mode-${mode}`,
          active && `is-${active.status}`,
          { held: drag && !drag.picked }
        ]"
      >
        <div class="banks">
          <button
            v-for="b in 8"
            :key="b"
            class="bank"
            :class="{
              active: b === bank,
              dwell: b === dwell,
              source: source !== undefined && bankOf(source) === b && b !== bank
            }"
            :data-bank="b"
            :aria-label="`Bank ${b}`"
            @click="bank = b"
          >
            {{ b }}<span v-if="bankPending[b]" class="dot" />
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
              :class="[
                cell.status && `can-${cell.status}`,
                {
                  active: cell.index === activeIndex,
                  pending: cell.pending,
                  copy: cell.copy,
                  source: cell.source,
                  to: cell.to,
                  next: cell.next,
                  extra: cell.extra,
                  done: cell.done
                }
              ]"
              :data-slot="cell.index"
              :title="title(cell)"
              @pointerdown="onDown($event, cell.index)"
              @click="onClick(cell.index)"
              @keydown="onCellKey($event, cell.index)"
            >
              <span class="cell-name"
                ><span v-if="cell.song || cell.extra" class="foot" aria-hidden="true">👣</span
                ><span v-else-if="cell.linked" class="foot" aria-hidden="true">🔗</span
                >{{ cell.name }}</span
              >
              <span v-if="cell.sign" class="cell-sign" aria-hidden="true">{{ cell.sign }}</span>
            </button>
          </template>
        </div>
        <svg v-if="arrows.length" class="pedal-arrows" aria-hidden="true">
          <defs>
            <marker
              v-for="k in ['new', 'back', 'old']"
              :id="`tip-${k}`"
              :key="k"
              viewBox="0 0 8 8"
              refX="6"
              refY="4"
              markerWidth="9"
              markerHeight="9"
              markerUnits="userSpaceOnUse"
              orient="auto"
            >
              <path d="M0 0L8 4L0 8Z" :class="k" />
            </marker>
          </defs>
          <g v-for="a in arrows" :key="a.kind" :class="a.kind">
            <path class="halo" :d="a.d" />
            <path class="line" :d="a.d" :marker-end="`url(#tip-${a.kind})`" />
          </g>
        </svg>
      </div>

      <div class="arrange-bar small">
        <div v-if="arrange.feedback && !drag" class="arrange-done" :class="arrange.feedback.tone">
          <span
            ><span aria-hidden="true">{{ arrange.feedback.tone === 'ok' ? '✓' : '⊘' }}</span>
            {{ arrange.feedback.text }}</span
          >
          <span class="arrange-next">
            <button
              v-if="arrange.feedback.back"
              class="btn small"
              title="Let the pedal come back from there, so the two setups form a loop"
              @click="arrange.drop('pedal', arrange.feedback.back.from, arrange.feedback.back.to)"
            >
              …and back
            </button>
            <button v-if="arrange.feedback.add" class="btn small" @click="arrange.acceptAdd()">
              {{ arrange.feedback.add.label }}
            </button>
            <button
              v-if="arrange.feedback.command !== undefined"
              class="btn small"
              @click="session.undo()"
            >
              Undo
            </button>
            <button class="icon-btn" aria-label="Close" @click="arrange.feedback = null">✕</button>
          </span>
        </div>
        <template v-else>
          <button
            v-for="(m, k) in MODES"
            :key="k"
            class="arrange-mode"
            :class="[`mode-${k}`, { on: mode === k }]"
            :disabled="activeIndex === null || !!arrange.asking"
            :aria-pressed="mode === k"
            :title="`Drag a slot${m.key ? ` with ${m.key} held` : ''}. Without dragging: click here, then the target for the open setup. Keyboard: arrow keys and ${m.letter} on a slot, then Enter.`"
            @click="pick(activeIndex!, k)"
          >
            <span class="arrange-icon" aria-hidden="true">{{ m.icon }}</span>
            <span
              ><kbd>{{ m.key ? `${m.key}+drag` : 'Drag' }}</kbd> {{ m.short }}</span
            >
          </button>
        </template>
      </div>
      <div class="sr-only" role="status">{{ spoken }}</div>
    </template>

    <Teleport to="body">
      <DropCard
        v-if="drag && (!drag.picked || drag.x)"
        :mode="drag.mode"
        :name="session.slotNames[drag.from]"
        :plan="active"
        :x="drag.x"
        :y="drag.y"
        :picked="drag.picked"
      />
      <div
        v-if="arrange.asking"
        class="ask-backdrop"
        @pointerdown.self="answer(false)"
        @keydown.esc.stop="answer(false)"
      >
        <div
          class="ask"
          role="alertdialog"
          aria-labelledby="ask-title"
          aria-describedby="ask-text"
          :style="dialogAt"
        >
          <b id="ask-title">{{ arrange.asking.ask?.title }}</b>
          <p id="ask-text">{{ arrange.asking.ask?.text }}</p>
          <div class="ask-buttons">
            <button ref="no" class="btn small" @click="answer(false)">
              {{ arrange.asking.ask?.no }}
            </button>
            <button class="btn small warn" @click="answer(true)">
              {{ arrange.asking.ask?.yes }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </section>
</template>
