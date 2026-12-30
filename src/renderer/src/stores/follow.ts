import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import type { Mp8Panel } from '@shared/api'
import { errorText, useMidiStatus } from '../queries'
import { useFirmware } from './firmware'
import { useNotes } from './notes'
import { useSession } from './session'
import { useUi } from './ui'

/** Clicks closer together than this count as looking for a setup: only the last one is sent. */
const SETTLE_MS = 180
const RETRY_MS = 250
/** A setup that the MP8 was told to go to is reported within this time. */
const ECHO_MS = 1500
const TRIES = 40
const BUSY = /busy|still running|is running|being (written|read)/i
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/**
 * The editor and the MP8 open the same setup. Live mode is about edits; this is about opening
 * setups. Only `openSlot` (the user opened something here) goes to the MP8, and what the MP8
 * reports is opened without it, so nothing goes back and forth.
 */
export const useFollow = defineStore('follow', () => {
  const session = useSession()
  const ui = useUi()
  const notes = useNotes()
  const firmware = useFirmware()
  const status = useMidiStatus()

  const editorFollows = useLocalStorage('mp8.follow.editor', true)
  const pianoFollows = useLocalStorage('mp8.follow.piano', true)

  /** What the MP8 can do, for the tooltips. */
  const reports = computed(() => status.value.connected && !!firmware.status.mp8?.reports)
  const chooses = computed(() => status.value.connected && !!firmware.status.mp8?.remote)

  const transferring = computed(() => session.writing || session.reading || firmware.active)

  // ---------------------------------------------------------------- the MP8 follows

  /** The slot to go to next. Newer ones replace it. */
  let wanted: number | null = null
  let wantedAt = 0
  const running = ref(false)
  /** The slot the MP8 is known to play. */
  let playing: number | null = null

  /** The user opens a slot in the editor. */
  function openSlot(slot: number): void {
    session.openSlot(slot)
    held.value = null
    if (!pianoFollows.value || !status.value.output) return
    wanted = slot
    wantedAt = Date.now()
    void run()
  }

  async function run(): Promise<void> {
    if (running.value) return
    running.value = true
    try {
      for (let tries = 0; wanted !== null;) {
        const wait = wantedAt + SETTLE_MS - Date.now()
        if (wait > 0) {
          await sleep(wait)
          continue
        }
        // Goes on by itself after the transfer.
        if (transferring.value) return
        const slot: number = wanted
        wanted = null
        if (!pianoFollows.value || !status.value.output) return
        try {
          await goTo(slot)
          tries = 0
        } catch (e) {
          const text = errorText(e)
          if (BUSY.test(text) && ++tries < TRIES) {
            wanted ??= slot
            await sleep(RETRY_MS)
          } else {
            tries = 0
            session.sendError = text
          }
        }
      }
    } finally {
      running.value = false
      settle()
    }
  }

  const isOpen = (slot: number): boolean =>
    session.current?.slot != null && session.canonical(slot) === session.current.slot

  async function goTo(slot: number): Promise<void> {
    const mp8 = firmware.status.mp8
    if (mp8?.mode === 'updater' || !isOpen(slot)) return
    await notes.release()
    if (!mp8?.remote) return void (await session.sendNow())
    // It can go there and play the unwritten changes at once.
    if (mp8.reports && session.pendingSlots.has(slot)) {
      echoes.push({ slot, until: Date.now() + ECHO_MS })
      playing = slot
      return void (await session.sendNow())
    }
    // Going there again would only drop changes made on the panel.
    if (!mp8.reports || playing !== slot) {
      echoes.push({ slot, until: Date.now() + ECHO_MS })
      held.value = null
      try {
        await window.mp8.midi.remote({ do: 'choose', slot })
      } catch (e) {
        echoes = echoes.filter((x) => x.slot !== slot)
        playing = null
        throw e
      }
      playing = slot
      session.sendError = null
      session.noteLoaded(slot)
    }
    // It loaded what is stored. Checked only now, so edits made meanwhile count too.
    if (wanted === null && isOpen(slot) && session.pendingSlots.has(slot)) await session.sendNow()
  }

  // ---------------------------------------------------------------- the editor follows

  /** Reports still to come of slots that the MP8 was told to go to. */
  let echoes: { slot: number; until: number }[] = []
  /** The newest report, while it can't be shown yet. */
  const held = ref<number | null>(null)

  /** What must not be disturbed: a drag, a dialog about the open setup, a transfer. */
  const engaged = computed(
    () =>
      running.value ||
      ui.pointerDown ||
      ui.arranging ||
      // The firmware dialog is not about a setup, and stays open after an update.
      (!!ui.dialog && ui.dialog !== 'firmware') ||
      session.reading
  )

  function onPanel(p: Mp8Panel): void {
    playing = p.mode === 'setup' ? p.slot : null
    // While writing, the MP8 may report the slots it stores.
    if (p.mode !== 'setup' || session.writing) return
    echoes = echoes.filter((e) => e.until > Date.now())
    const n = echoes.findIndex((e) => e.slot === p.slot)
    if (n >= 0) {
      const newest = n === echoes.length - 1
      echoes = echoes.slice(n + 1)
      if (!newest || wanted !== null) return
      // It did what it was told; that is known already.
      if (session.openedSlot === p.slot && isOpen(p.slot)) return
    }
    if (!editorFollows.value) return
    held.value = p.slot
    settle()
  }

  function settle(): void {
    const slot = held.value
    if (slot === null || engaged.value) return
    held.value = null
    if (!editorFollows.value || !session.stored) return
    // Nothing leads back to an edited capture, so the user has to leave it.
    if (session.current?.slot === null) return
    if (session.openedSlot === slot && isOpen(slot)) return loaded(slot)
    // A value being typed belongs to the setup that is open now.
    const field = document.activeElement
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) field.blur()
    session.openSlot(slot)
    loaded(slot)
  }

  /**
   * The MP8 loaded the open setup by itself, so it plays what is stored. In live mode it gets the
   * unwritten changes, if it can play them without leaving the slot.
   */
  function loaded(slot: number): void {
    session.noteLoaded(slot)
    const able = firmware.status.mp8?.reports
    if (able && session.live && session.pendingSlots.has(slot)) void session.sendNow()
  }

  /** After a remote action: firmware without reports doesn't tell by itself what it plays now. */
  function onRemote(p: Mp8Panel): void {
    if (firmware.status.mp8?.reports) return
    onPanel(p)
    if (p.mode === 'setup' && isOpen(p.slot)) session.noteLoaded(p.slot)
  }

  watch(engaged, (on) => !on && settle())
  watch(transferring, (on) => {
    if (!on && wanted !== null) void run()
  })
  watch([() => session.writing, () => firmware.active], () => (playing = null))
  watch(
    () => status.value.connected,
    () => {
      playing = null
      echoes = []
      held.value = null
    }
  )
  watch(pianoFollows, (on) => !on && (wanted = null))
  watch(editorFollows, (on) => !on && (held.value = null))

  const bind = (): (() => void) => window.mp8.midi.onPanel(onPanel)

  return {
    editorFollows,
    pianoFollows,
    reports,
    chooses,
    openSlot,
    onPanel,
    onRemote,
    bind
  }
})
