import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { FirmwareStatus } from '@shared/api'

/** Firmware state, pushed by the main process. */
export const useFirmware = defineStore('firmware', () => {
  const status = ref<FirmwareStatus>({
    hasOriginal: false,
    firmwares: [],
    job: null,
    mp8: null,
    settings: []
  })
  window.mp8.firmware.status().then((s) => (status.value = s))
  window.mp8.firmware.onStatus((s) => (status.value = s))

  const job = computed(() => status.value.job)
  const active = computed(() => job.value?.phase === 'sending')

  /** By time, not by packets: erasing at the start takes 40 s in which nothing is sent. */
  const progress = computed(() => {
    const j = job.value
    if (!j?.durationMs) return { fraction: 0, left: null }
    const elapsed = j.updatedAt - j.startedAt
    const left = Math.max(0, Math.ceil((j.durationMs - elapsed) / 1000))
    return {
      fraction: j.phase === 'done' ? 1 : Math.min(0.995, elapsed / j.durationMs),
      left: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
    }
  })
  const bar = computed(() =>
    active.value
      ? {
          fraction: progress.value.fraction,
          text: `Sending firmware · don't switch the MP8 off${progress.value.left ? ` · ${progress.value.left} left` : ''}`,
          tone: 'send' as const
        }
      : null
  )

  return { status, job, active, progress, bar }
})
