import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { SendProgress } from '@shared/api'
import { wireSeconds, type DumpKind } from '@shared/mp8/sysex'

export type ExpectKind = 'all' | 'current' | 'sounds'

const EXPECTED_BYTES: Record<ExpectKind, number> = {
  all: 110599,
  current: 439,
  sounds: 13319
}

/**
 * Transfer state for the progress bar. Outgoing progress is pushed by the main process
 * (time-based; MIDI speed is fixed). Incoming dumps can't be observed until complete (the driver
 * delivers a SysEx only at F7), so "receive" is a waiting state the user arms before pressing
 * Dump on the MP8.
 */
export const useTransfer = defineStore('transfer', () => {
  const send = ref<SendProgress | null>(null)
  const expecting = ref<{ kind: ExpectKind; since: number; purpose: string } | null>(null)
  const flash = ref<{ label: string; ok: boolean; at: number } | null>(null)
  const now = ref(Date.now())
  let ticker: ReturnType<typeof setInterval> | undefined

  function tick(on: boolean): void {
    if (on && !ticker) ticker = setInterval(() => (now.value = Date.now()), 250)
    if (!on && ticker) {
      clearInterval(ticker)
      ticker = undefined
    }
  }

  function bind(): void {
    window.mp8.midi.onProgress((p) => {
      send.value = p
      if (p.phase === 'done' || p.phase === 'error') {
        flash.value = {
          label: p.phase === 'done' ? `${p.label}: done` : `${p.label}: ${p.error}`,
          ok: p.phase === 'done',
          at: Date.now()
        }
        setTimeout(() => {
          if (send.value?.id === p.id) send.value = null
        }, 400)
      }
    })
  }

  /** A short message below the top bar. */
  function tell(label: string, ok = true): void {
    flash.value = { label, ok, at: Date.now() }
  }

  function expect(kind: ExpectKind, purpose = ''): void {
    expecting.value = { kind, since: Date.now(), purpose }
    tick(true)
  }

  function cancelExpect(): void {
    expecting.value = null
    tick(false)
  }

  function received(kind: DumpKind): void {
    const label =
      kind === 'all'
        ? 'Received Dump All Setup'
        : kind === 'sounds'
          ? 'Received Dump All Sound'
          : 'Received Dump Current'
    if (expecting.value && (expecting.value.kind === kind || kind !== 'current')) cancelExpect()
    flash.value = { label, ok: true, at: Date.now() }
  }

  /** What the bar shows: a fraction (null = indeterminate) and a text. */
  const bar = computed(() => {
    void now.value
    const s = send.value
    if (s && (s.phase === 'sending' || s.phase === 'queued')) {
      const left = Math.max(0, Math.ceil((s.etaMs - (Date.now() - s.startedAt)) / 1000))
      return {
        fraction: s.sent / s.total,
        text: `${s.label} · ${Math.round((s.sent / s.total) * 100)}% · ${left} s left`,
        tone: 'send' as const
      }
    }
    const e = expecting.value
    if (e) {
      const waited = Math.round((Date.now() - e.since) / 1000)
      const what =
        e.kind === 'all'
          ? 'Dump All Setup'
          : e.kind === 'sounds'
            ? 'Dump All Sound'
            : 'Dump Current'
      return {
        fraction: null,
        text: `Waiting for ${what} from the MP8 (takes about ${Math.ceil(wireSeconds(EXPECTED_BYTES[e.kind]))} s once started) · ${waited} s`,
        tone: 'receive' as const
      }
    }
    return null
  })

  return { send, expecting, flash, bar, bind, expect, cancelExpect, received, tell }
})
