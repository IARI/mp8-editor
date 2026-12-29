import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { slotLabel } from '@shared/mp8/sysex'
import {
  chainOf,
  contentOf,
  dropUnused,
  findFits,
  freeSlots,
  longestRun,
  type Song,
  type SongState
} from '@shared/mp8/songs'
import { useSession } from './session'
import { useUi } from './ui'

const newId = (): string => crypto.randomUUID()

/** Building songs. Every action is one undo step; the session store holds the state. */
export const useSongs = defineStore('songs', () => {
  const session = useSession()
  const ui = useUi()

  const list = computed(() => session.songs.songs)
  const current = computed(() => list.value.find((s) => s.id === ui.songId) ?? null)
  const free = computed(() => {
    void session.rev
    return session.stored ? freeSlots(session.songs, session.recordAt) : []
  })
  const fits = computed(() =>
    current.value ? findFits(session.songs, session.songs, current.value.id, free.value) : []
  )

  const error = ref<string | null>(null)
  /** A change that would move a song whose position is already on the MP8. */
  const pendingMove = ref<{ song: string; from: number; to: number; apply: () => void } | null>(
    null
  )

  function clearMessages(): void {
    error.value = null
    pendingMove.value = null
  }

  /**
   * Commits a changed song, finding a position for it when needed. `keep` is false when the user
   * asks for a new position.
   */
  function commitSong(
    label: string,
    next: SongState,
    songId: string,
    { keep = true, contents }: { keep?: boolean; contents?: Record<string, Uint8Array> } = {}
  ): boolean {
    clearMessages()
    const pruned = dropUnused(next)
    const song = pruned.songs.find((s) => s.id === songId)!
    const found = findFits(session.songs, pruned, songId, free.value)
    const place = (start: number | null, pinned: boolean): SongState => ({
      ...pruned,
      songs: pruned.songs.map((s) => (s.id === songId ? { ...s, start, pinned } : s))
    })
    if (!song.steps.length) {
      session.commitSongs(label, place(null, false), contents)
      return true
    }
    if (!found.length) {
      error.value = `${chainOf(song).length} slots in a row don't fit. The longest free stretch is ${longestRun(free.value)} slots. Shorten the song, or split it in two.`
      return false
    }
    const best = found[0].start
    const written = !!session.songMeta.written[songId] && song.start !== null
    const valid = found.some((f) => f.start === song.start)
    if (valid && (song.pinned || (keep && written))) {
      session.commitSongs(label, place(song.start, song.pinned), contents)
      return true
    }
    if (keep && written && song.start !== null) {
      pendingMove.value = {
        song: songId,
        from: song.start,
        to: best,
        apply: () => {
          clearMessages()
          session.commitSongs(label, place(best, false), contents)
        }
      }
      return false
    }
    session.commitSongs(label, place(best, false), contents)
    return true
  }

  function patchSong(id: string, change: Partial<Song>, state = session.songs): SongState {
    return { ...state, songs: state.songs.map((s) => (s.id === id ? { ...s, ...change } : s)) }
  }

  /** The linked setup in a slot, linking it if it isn't part of any song yet. */
  function linkSlot(state: SongState, slot: number): { state: SongState; setup: string } {
    const existing = session.layout.get(slot)
    if (existing) return { state, setup: existing.setup }
    const id = newId()
    const setup = { id, name: session.slotNames[slot], home: slot }
    return { state: { ...state, setups: { ...state.setups, [id]: setup } }, setup: id }
  }

  /** Starts a song with the setup in `slot` as its first part. */
  function create(slot: number | null): void {
    clearMessages()
    const id = newId()
    const linked = slot === null ? null : linkSlot(session.songs, slot)
    const base = linked?.state ?? session.songs
    const name = linked ? base.setups[linked.setup].name : 'New song'
    const song: Song = {
      id,
      name,
      steps: linked ? [linked.setup] : [],
      tag: true,
      guard: false,
      start: null,
      pinned: false
    }
    if (commitSong(`New song "${name}"`, { ...base, songs: [...base.songs, song] }, id))
      ui.songId = id
  }

  function remove(id: string): void {
    clearMessages()
    const song = list.value.find((s) => s.id === id)
    if (!song) return
    session.commitSongs(
      `Delete song "${song.name}"`,
      dropUnused({ ...session.songs, songs: list.value.filter((s) => s.id !== id) })
    )
    if (ui.songId === id) ui.songId = null
  }

  function rename(id: string, name: string): void {
    const clean = name.trim()
    if (!clean || list.value.find((s) => s.id === id)?.name === clean) return
    session.commitSongs(`Song name → "${clean}"`, patchSong(id, { name: clean }))
  }

  function addSlot(song: Song, slot: number): boolean {
    const { state, setup } = linkSlot(session.songs, slot)
    return commitSong(
      `${song.name}: add "${state.setups[setup].name}"`,
      patchSong(song.id, { steps: [...song.steps, setup] }, state),
      song.id
    )
  }
  function addSetup(song: Song, setup: string): boolean {
    return commitSong(
      `${song.name}: add "${session.songs.setups[setup].name}"`,
      patchSong(song.id, { steps: [...song.steps, setup] }),
      song.id
    )
  }
  function removeStep(song: Song, step: number): boolean {
    return commitSong(
      `${song.name}: remove part ${step + 1}`,
      patchSong(song.id, { steps: song.steps.filter((_, i) => i !== step) }),
      song.id
    )
  }
  function moveStep(song: Song, from: number, to: number): boolean {
    if (from === to || to < 0 || to >= song.steps.length) return false
    const steps = [...song.steps]
    steps.splice(to, 0, ...steps.splice(from, 1))
    return commitSong(
      `${song.name}: move part ${from + 1} to ${to + 1}`,
      patchSong(song.id, { steps }),
      song.id
    )
  }
  function setTag(song: Song, tag: boolean): void {
    commitSong(
      `${song.name}: part numbers ${tag ? 'on' : 'off'}`,
      patchSong(song.id, { tag }),
      song.id
    )
  }
  function setGuard(song: Song, guard: boolean): void {
    commitSong(
      `${song.name}: extra-press protection ${guard ? 'on' : 'off'}`,
      patchSong(song.id, { guard }),
      song.id
    )
  }
  function setLoop(song: Song, loop: boolean): void {
    commitSong(
      `${song.name}: start over after the last part ${loop ? 'on' : 'off'}`,
      patchSong(song.id, { loop }),
      song.id
    )
  }
  /** Null puts the song back to the automatic position. */
  function setStart(song: Song, start: number | null): void {
    commitSong(
      `${song.name}: ${start === null ? 'automatic position' : `move to ${slotLabel(start)}`}`,
      patchSong(song.id, start === null ? { pinned: false } : { start, pinned: true }),
      song.id,
      { keep: false }
    )
  }

  /** Gives one part its own copy of the setup, so it can differ from the other parts. */
  function makeVariant(song: Song, step: number): boolean {
    const state = session.songs
    const from = state.setups[song.steps[step]]
    const data = contentOf(state, from.id, session.recordAt)
    if (!data) return false
    const names = new Set(Object.values(state.setups).map((s) => s.name))
    let name = ''
    for (let n = 2; !name || names.has(name); n++) {
      const suffix = ` ${n}`
      name = from.name.slice(0, 14 - suffix.length).trimEnd() + suffix
    }
    const id = newId()
    return commitSong(
      `${song.name}: make part ${step + 1} "${name}"`,
      patchSong(
        song.id,
        { steps: song.steps.map((s, i) => (i === step ? id : s)) },
        { ...state, setups: { ...state.setups, [id]: { id, name, home: null } } }
      ),
      song.id,
      { contents: { [id]: data } }
    )
  }

  return {
    list,
    current,
    free,
    fits,
    error,
    pendingMove,
    clearMessages,
    create,
    remove,
    rename,
    addSlot,
    addSetup,
    removeStep,
    moveStep,
    setTag,
    setGuard,
    setLoop,
    setStart,
    makeVariant
  }
})
