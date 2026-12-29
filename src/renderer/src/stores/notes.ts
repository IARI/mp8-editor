import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { errorText, useMidiStatus } from '../queries'
import { useFirmware } from './firmware'
import { useSession } from './session'

const TRIES = 40
const RETRY_MS = 50

/** Plays the MP8 from the screen: one note at a time. Every note that began is also ended. */
export const useNotes = defineStore('notes', () => {
  const status = useMidiStatus()
  const session = useSession()
  const firmware = useFirmware()

  const sounding = ref<{ note: number; velocity: number } | null>(null)
  const error = ref<string | null>(null)
  /** Why no note can be played now. */
  const why = computed(() => {
    if (!status.value.connected) return 'not connected'
    if (firmware.active) return 'updating'
    return session.writing || session.reading ? 'busy' : null
  })

  // One after the other, so that a note can't end before it begins.
  let last: Promise<void> = Promise.resolve()
  function send(note: number, velocity: number): void {
    last = last.then(async () => {
      // The end of a note has to arrive, so it gets more than one try.
      for (let i = 0; i < (velocity ? 1 : TRIES); i++) {
        try {
          await window.mp8.midi.playNote(note, velocity)
          if (velocity) error.value = null
          return
        } catch (e) {
          error.value = errorText(e)
          if (!velocity) await new Promise((r) => setTimeout(r, RETRY_MS))
        }
      }
    })
  }

  /** Also glides: the note before ends first. */
  function press(note: number, velocity: number): void {
    if (sounding.value?.note === note) return
    release()
    if (why.value) return
    sounding.value = { note, velocity }
    send(note, velocity)
  }

  /** Resolves when the MP8 got it. */
  function release(): Promise<void> {
    const s = sounding.value
    sounding.value = null
    if (s) send(s.note, 0)
    return last
  }

  // Another setup, or a transfer: the end of the note has to get there first.
  watch([() => session.currentKey, why], () => void release(), { flush: 'sync' })

  return { sounding, error, why, press, release }
})
