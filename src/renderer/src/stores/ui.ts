import { defineStore } from 'pinia'
import { ref } from 'vue'
import { useLocalStorage } from '@vueuse/core'

export type Dialog = 'write' | 'merge' | 'quickOpen' | 'receive' | 'firmware' | null

/** View state that is not part of the setup data. */
export const useUi = defineStore('ui', () => {
  /** Focused note cell: clicking a key or playing a note on the MP8 sets it. */
  const noteTarget = ref<{ id: string; set: (note: number) => void } | null>(null)
  const dialog = ref<Dialog>(null)
  /** The write dialog starts by itself (Ctrl+Shift+S). It takes this back when it opens. */
  const writeDirectly = ref(false)
  /** Go to setup (Ctrl+P) hands the chosen slot to this instead of opening it. */
  const pickSetup = ref<((slot: number) => void) | null>(null)
  /** The song shown above the setup editor. */
  const songId = ref<string | null>(null)
  const tab = ref<'matrix' | 'bytes'>('matrix')
  /** Also show zones and zone parts that are switched off (persisted). */
  const showOff = useLocalStorage('mp8.showOff', false)
  /** Zones whose INT and MIDI settings are edited separately (persisted). */
  const separate = useLocalStorage<number[]>('mp8.separateZones', [])
  const isMirrored = (zone: number): boolean => !separate.value.includes(zone)
  function toggleMirror(zone: number): void {
    separate.value = isMirrored(zone)
      ? [...separate.value, zone]
      : separate.value.filter((z) => z !== zone)
  }
  const diffOnly = ref(false)
  const showUndecoded = ref(false)
  /** Matrix groups the user folded away (persisted). */
  const collapsed = useLocalStorage<string[]>('mp8.collapsed', [
    'Knobs',
    'Velocity',
    'Solo',
    'Pedals & wheels',
    'Piano',
    'MIDI out'
  ])
  /** Last note played on the MP8 (for the keyboard map highlight). */
  const playing = ref(new Set<number>())
  /** A mouse button is down, or a setup is being moved: the MP8 must not switch setups now. */
  const pointerDown = ref(false)
  const arranging = ref(false)
  /** Highlighted byte for the raw view (from "unknown byte changed" links). */
  const focusByte = ref<number | null>(null)

  return {
    noteTarget,
    dialog,
    writeDirectly,
    pickSetup,
    songId,
    tab,
    showOff,
    isMirrored,
    toggleMirror,
    diffOnly,
    showUndecoded,
    collapsed,
    playing,
    pointerDown,
    arranging,
    focusByte
  }
})
