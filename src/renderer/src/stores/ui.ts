import { defineStore } from 'pinia'
import { ref } from 'vue'

export type Dialog = 'write' | 'merge' | 'quickOpen' | 'receive' | null

/** View state that is not part of the setup data. */
export const useUi = defineStore('ui', () => {
  /** Focused note cell: clicking a key or playing a note on the MP8 sets it. */
  const noteTarget = ref<{ id: string; set: (note: number) => void } | null>(null)
  const dialog = ref<Dialog>(null)
  const tab = ref<'matrix' | 'bytes'>('matrix')
  /** Which halves of each zone the matrix shows. */
  const parts = ref<'both' | 'internal' | 'external'>('both')
  const diffOnly = ref(false)
  const showUndecoded = ref(false)
  /** Last note played on the MP8 (for the keyboard map highlight). */
  const playing = ref(new Set<number>())
  /** Highlighted byte for the raw view (from "unknown byte changed" links). */
  const focusByte = ref<number | null>(null)

  return { noteTarget, dialog, tab, parts, diffOnly, showUndecoded, playing, focusByte }
})
