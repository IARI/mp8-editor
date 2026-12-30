<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, useId, watch } from 'vue'
import { useEventListener } from '@vueuse/core'
import InstrumentIcon from '../InstrumentIcon.vue'
import { filterGroups, type PickGroup, type PickItem } from '../../instruments'
import { useSession } from '../../stores/session'

/**
 * Choice from a long list, with search and categories. The arrow keys set each value right away,
 * so with Live on the MP8 plays it; Escape goes back. All of that is one undo step.
 */
const props = withDefaults(
  defineProps<{
    /** Null: a value that isn't in the list; `text` says what it is. */
    value: number | null
    groups: PickGroup[]
    text: string
    /** What is chosen here, for the search field: "Search 256 sounds". */
    what: string
    label?: string
    /** Text of the stored value, if this one is different. */
    stored?: string | null
    storedValue?: number | null
    /** The MP8 makes the difference heard. */
    audible?: boolean
    disabled?: boolean
  }>(),
  { label: '', stored: null, storedValue: null, audible: false, disabled: false }
)
const emit = defineEmits<{ set: [value: number] }>()
const session = useSession()

const open = ref(false)
const query = ref('')
const trigger = ref<HTMLButtonElement | null>(null)
const pop = ref<HTMLElement | null>(null)
const input = ref<HTMLInputElement | null>(null)
const list = ref<HTMLElement | null>(null)
const id = useId()

const all = computed(() => props.groups.flatMap((g) => g.items))
const current = computed(() => all.value.find((i) => i.value === props.value))
const hits = computed(() => filterGroups(props.groups, query.value))
const flat = computed(() => hits.value.flatMap((g) => g.items))
/** Few groups need no overview. */
const overview = computed(() => props.groups.length > 2)
const category = computed(() =>
  props.groups.findIndex((g) => g.items.some((i) => i.value === props.value))
)
const before = ref('')
const footer = computed(() => {
  if (before.value !== props.text)
    return `Trying “${props.text}” · Enter keeps it · Esc goes back to “${before.value}”`
  const arrows = props.audible && session.live ? '↑ ↓ plays each on the MP8' : '↑ ↓ to choose'
  return `${arrows} · Enter keeps it · Esc goes back`
})

// ------------------------------------------------------------ position

const HEIGHT = 390
const MARGIN = 8
const place = ref<Record<string, string>>({})
function position(): void {
  if (!open.value || !trigger.value) return
  const r = trigger.value.getBoundingClientRect()
  const width = Math.min(overview.value ? 540 : 320, innerWidth - 2 * MARGIN)
  const below = innerHeight - r.bottom - MARGIN
  const above = r.top - MARGIN
  const down = below >= HEIGHT || below >= above
  place.value = {
    // The list is outside of the zone, but keeps its colour.
    '--accent': getComputedStyle(trigger.value).getPropertyValue('--accent'),
    left: `${Math.max(MARGIN, Math.min(r.left, innerWidth - width - MARGIN))}px`,
    width: `${width}px`,
    height: `${Math.min(HEIGHT, (down ? below : above) - 4)}px`,
    ...(down ? { top: `${r.bottom + 4}px` } : { bottom: `${innerHeight - r.top + 4}px` })
  }
}
useEventListener(window, 'resize', position)
useEventListener(window, 'scroll', position, { capture: true, passive: true })

/** Brings the chosen item, or else the first one, into view. */
async function reveal(): Promise<void> {
  await nextTick()
  const el = list.value
  if (!el) return
  const item = el.querySelector<HTMLElement>('[aria-selected=true]')
  el.scrollTop = item ? item.offsetTop - el.clientHeight / 2 : 0
}
function goTo(group: number): void {
  const head = list.value?.querySelectorAll<HTMLElement>('.picker-group')[group]
  if (head) list.value!.scrollTop = head.offsetTop
}

// ------------------------------------------------------------ open and close

async function show(text = ''): Promise<void> {
  if (open.value || props.disabled) return
  before.value = props.text
  query.value = text
  session.beginTrial()
  open.value = true
  position()
  await reveal()
  input.value?.focus({ preventScroll: true })
}
function close(keep: boolean, refocus = true): void {
  if (!open.value) return
  open.value = false
  session.endTrial(keep)
  if (refocus) trigger.value?.focus({ preventScroll: true })
}
function onBlur(e: FocusEvent): void {
  // Switching to another window is no decision.
  if (!document.hasFocus() || pop.value?.contains(e.relatedTarget as Node | null)) return
  close(true, false)
}
// Another setup was opened, e.g. on the MP8.
watch(
  () => session.currentKey,
  () => close(true, false)
)
onUnmounted(() => close(true, false))

function choose(item: PickItem): void {
  if (item.value !== props.value) emit('set', item.value)
}
function move(by: number): void {
  if (!flat.value.length) return
  const now = flat.value.findIndex((i) => i.value === props.value)
  const next = now < 0 ? 0 : Math.max(0, Math.min(flat.value.length - 1, now + by))
  choose(flat.value[next])
  void reveal()
}

function onSearchKey(e: KeyboardEvent): void {
  const by = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key]
  if (by) move(by)
  else if (e.key === 'Enter') {
    // After a search, Enter takes the first hit unless one was chosen.
    if (query.value && !flat.value.some((i) => i.value === props.value)) {
      if (!flat.value.length) return
      choose(flat.value[0])
    }
    close(true)
  } else if (e.key === 'Escape') close(false)
  else return
  e.preventDefault()
  e.stopPropagation()
}
function onTriggerKey(e: KeyboardEvent): void {
  if (e.ctrlKey || e.metaKey || e.altKey) return
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') void show()
  else if (e.key.length === 1 && e.key !== ' ') void show(e.key)
  else return
  e.preventDefault()
}
</script>

<template>
  <button
    ref="trigger"
    type="button"
    class="picker"
    :class="{ changed: stored !== null }"
    :disabled="disabled"
    aria-haspopup="listbox"
    :aria-expanded="open"
    :aria-label="label ? `${label}: ${text}` : undefined"
    :title="[label, text, stored !== null && `stored: ${stored}`].filter(Boolean).join(' · ')"
    @mousedown="open && $event.preventDefault()"
    @click="open ? close(true) : show()"
    @keydown="onTriggerKey"
  >
    <InstrumentIcon v-if="current?.icon" :name="current.icon" />
    <span>{{ text }}</span>
  </button>
  <Teleport to="body">
    <!-- mousedown would take the focus from the search field, which closes the list -->
    <div
      v-if="open"
      ref="pop"
      class="picker-pop"
      :style="place"
      @mousedown="$event.target !== input && $event.preventDefault()"
    >
      <input
        ref="input"
        v-model="query"
        :placeholder="`Search ${all.length} ${what}`"
        :aria-label="`Search ${what}`"
        role="combobox"
        aria-expanded="true"
        :aria-controls="id"
        :aria-activedescendant="current ? `${id}-${current.value}` : undefined"
        autocomplete="off"
        spellcheck="false"
        @input="reveal"
        @keydown="onSearchKey"
        @blur="onBlur"
      />
      <div class="picker-body" :class="{ overview }">
        <div v-if="overview" class="picker-cats">
          <button
            v-for="(g, i) in hits"
            :key="g.title"
            type="button"
            tabindex="-1"
            :class="{ active: i === category }"
            :disabled="!g.items.length"
            @click="goTo(i)"
          >
            <span>{{ g.title }}</span> <span class="muted">{{ g.items.length }}</span>
          </button>
        </div>
        <div :id="id" ref="list" class="picker-list" role="listbox" :aria-label="what">
          <div v-for="g in hits" :key="g.title" class="picker-group" role="group">
            <template v-if="g.items.length">
              <div class="picker-title">{{ g.title }}</div>
              <button
                v-for="item in g.items"
                :id="`${id}-${item.value}`"
                :key="item.value"
                type="button"
                class="picker-item"
                role="option"
                tabindex="-1"
                :aria-selected="item.value === value"
                @click="(choose(item), close(true))"
              >
                <InstrumentIcon v-if="item.icon" :name="item.icon" />
                <span>{{ item.label }}</span>
                <span v-if="stored !== null && item.value === storedValue" class="picker-stored"
                  >stored</span
                >
                <small v-if="item.note" :title="item.noteTitle">{{ item.note }}</small>
              </button>
            </template>
          </div>
          <p v-if="!flat.length" class="muted">Nothing found.</p>
        </div>
      </div>
      <div class="picker-foot">{{ footer }}</div>
    </div>
  </Teleport>
</template>
