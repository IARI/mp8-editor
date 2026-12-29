import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { diffOffsets, getName, setName, slotLabel } from '@shared/mp8/sysex'
import { pedalTarget, setPedalTarget } from '@shared/mp8/pedal'
import { chainOf, findFits, layoutOf } from '@shared/mp8/songs'
import {
  leadingTo,
  moveSong,
  swapParts,
  swapSlots,
  whyNoFit,
  type Arrangement
} from '@shared/mp8/arrange'
import { useSession } from './session'
import { useSongs } from './songs'

/** Drag, Shift+drag and Ctrl+drag in the grid of stored setups. */
export type ArrangeMode = 'swap' | 'copy' | 'pedal'

export interface Plan {
  mode: ArrangeMode
  from: number
  to: number
  /** `confirm`: something would be lost. `same`: nothing would change. */
  status: 'ok' | 'confirm' | 'blocked' | 'same'
  /** What a drop does, or why it can't, in words. */
  title: string
  notes: string[]
  /** Names that slots get, including the ones of a whole song that moves. */
  names: Map<number, string>
  /** Slots that belong to a song afterwards. */
  songSlots: Set<number>
  /** Slots that only change because their pedal leads to a setup that moves. */
  extra: number[]
  /** Shown after the drop. */
  done: string
  run: () => boolean
}

export interface Feedback {
  text: string
  tone: 'ok' | 'bad'
  mode: ArrangeMode
  slots: number[]
  /** The step in the edit history, to offer undoing it. */
  command?: number
  /** Offer to let the pedal come back: a drop the other way round. */
  back?: { from: number; to: number }
}

const plural = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`
const list = (slots: number[]): string =>
  slots.slice(0, 3).map(slotLabel).join(', ') + (slots.length > 3 ? ' …' : '')

/** Works out what a drop would do, for the preview, and does it. */
export const useArrange = defineStore('arrange', () => {
  const session = useSession()
  const songs = useSongs()

  const feedback = ref<Feedback | null>(null)
  /** A drop that waits for a confirmation. */
  const asking = ref<Plan | null>(null)

  const quote = (slot: number): string => `“${session.slotNames[slot]}”`
  const songOf = (slot: number) => {
    const id = session.layout.get(slot)?.song
    return songs.list.find((s) => s.id === id)
  }
  const busy = computed(() =>
    session.writing || session.reading ? 'Wait until the transfer with the MP8 is done' : null
  )

  function plan(mode: ArrangeMode, from: number, to: number): Plan {
    const base: Plan = {
      mode,
      from,
      to,
      status: 'same',
      title: '',
      notes: [],
      names: new Map(),
      songSlots: new Set(),
      extra: [],
      done: '',
      run: () => false
    }
    const blocked = (title: string): Plan => ({ ...base, status: 'blocked', title })
    if (!session.stored) return blocked('No setups are loaded yet')
    if (busy.value) return blocked(busy.value)
    if (!session.songsReady)
      return blocked(session.songsError ?? 'The pedal songs are not loaded yet')
    if (from === to)
      return { ...base, title: `Leave ${quote(from)} as it is`, done: 'Nothing changed' }
    if (mode === 'swap') return planSwap(base, blocked)
    if (mode === 'copy') return planCopy(base, blocked)
    return planPedal(base, blocked)
  }

  /** Fills in what follows from the new contents of the slots. */
  function arranged(base: Plan, change: Arrangement, title: string, done: string): Plan {
    const { from, to } = base
    const names = new Map<number, string>()
    for (const [slot, record] of change.records) names.set(slot, getName(record))
    for (const slot of [from, to]) if (!names.has(slot)) names.set(slot, session.slotNames[slot])
    const places = new Set([from, to, ...[...change.moved].flat()])
    const extra = [...change.records.keys()].filter(
      (s) => !places.has(s) && !session.layout.get(s)?.song
    )
    extra.forEach((s) => names.delete(s))
    const notes: string[] = []
    if (extra.length)
      notes.push(
        `The pedal of ${list(extra)} follows, so ${plural(change.records.size, 'slot')} to write`
      )
    return {
      ...base,
      status: change.records.size ? 'ok' : 'same',
      title: change.records.size ? title : 'Both slots hold the same',
      notes,
      names,
      songSlots: new Set([...layoutOf(change.state)].filter(([, p]) => p.song).map(([s]) => s)),
      extra,
      done: `${done}. ${plural(change.records.size, 'slot')} changed${extra.length ? `, with the pedal of ${list(extra)}` : ''}`,
      run: () => session.arrange(done, change)
    }
  }

  function planSwap(base: Plan, blocked: (why: string) => Plan): Plan {
    const { from, to } = base
    const state = session.songs
    const song = songOf(from)
    const there = songOf(to)
    if (!song) {
      if (there)
        return blocked(
          `${slotLabel(to)} belongs to the song “${there.name}”. Drag one of its parts to move the song`
        )
      return arranged(
        base,
        swapSlots(state, from, to, session.recordAt),
        `${quote(from)} and ${quote(to)} change places`,
        `${quote(from)} ⇄ ${quote(to)}`
      )
    }
    const part = session.layout.get(from)!.step!
    if (there?.id === song.id) {
      const other = session.layout.get(to)!.step!
      if (song.steps[part] === song.steps[other])
        return { ...base, title: 'Both parts are the same setup', done: 'Nothing changed' }
      const done = `${song.name}: parts ${part + 1} and ${other + 1} change places`
      return arranged(
        base,
        swapParts(state, song, part, other, session.recordAt),
        `Parts ${part + 1} and ${other + 1} of “${song.name}” change places`,
        done
      )
    }
    const length = chainOf(song).length
    const start = song.start! + to - from
    const fits = findFits(state, state, song.id, songs.free)
    const why = whyNoFit(state, song, start, songs.free, fits)
    const whole = `The song “${song.name}” (${plural(length, 'slot')}) only moves as a whole`
    if (why === 'end') return blocked(`${whole} and would not fit between 1-1-A and 8-8-D`)
    if (why?.song)
      return blocked(
        `${whole}, and ${slotLabel(why.slot)} belongs to “${songs.list.find((s) => s.id === why.song)?.name}”`
      )
    if (why)
      return blocked(`${whole} and would overwrite ${quote(why.slot)} in ${slotLabel(why.slot)}`)
    const range =
      length === 1 ? slotLabel(start) : `${slotLabel(start)} – ${slotLabel(start + length - 1)}`
    return arranged(
      base,
      moveSong(state, song, start, session.recordAt),
      `Move the whole song “${song.name}” to ${range}`,
      `Song “${song.name}” moved to ${range}`
    )
  }

  /** The copy stands on its own: no part number, no link, and no pedal target set by a song. */
  function copyOf(slot: number): Uint8Array {
    const record = session.recordAt(slot).slice()
    const place = session.layout.get(slot)
    if (place) setName(record, session.songs.setups[place.setup].name)
    if (place?.song) setPedalTarget(record, null)
    return record
  }

  function planCopy(base: Plan, blocked: (why: string) => Plan): Plan {
    const { from, to } = base
    const there = songOf(to)
    if (there)
      return blocked(
        `${slotLabel(to)} belongs to the song “${there.name}” and can't be overwritten`
      )
    if (session.layout.has(to))
      return blocked(`${quote(to)} is linked with a pedal song and can't be overwritten`)
    const record = copyOf(from)
    const name = `“${getName(record)}”`
    if (!diffOffsets(record, session.recordAt(to)).length)
      return { ...base, title: `${slotLabel(to)} already holds the same`, done: 'Nothing changed' }
    const stock = songs.free[to]
    const plan = arranged(
      base,
      { state: session.songs, records: new Map([[to, record]]), moved: new Map() },
      `Copy ${name} to ${slotLabel(to)}`,
      `Copy of ${name} in ${slotLabel(to)}`
    )
    plan.names = new Map([[to, getName(record)]])
    plan.notes = []
    if (stock) plan.notes.push(`Replaces a factory template. The MP8 has more of ${quote(to)}`)
    else {
      plan.status = 'confirm'
      const draft = session.pendingSlots.has(to) ? ', with changes not written yet' : ''
      plan.notes.push(`Overwrites ${quote(to)}${draft}. You will be asked first`)
    }
    if (session.layout.has(from)) plan.notes.push('The copy is separate from the song')
    const leading = leadingTo(to, session.recordAt)
    if (leading.length) plan.notes.push(`The pedal of ${list(leading)} will lead to the copy`)
    return plan
  }

  function planPedal(base: Plan, blocked: (why: string) => Plan): Plan {
    const { from, to } = base
    const song = songOf(from)
    if (song) return blocked(`The song “${song.name}” sets where the pedal goes from here`)
    const old = pedalTarget(session.recordAt(from))
    const lead = (target: number | null, done: string) => (): boolean => {
      const record = session.recordAt(from).slice()
      setPedalTarget(record, target)
      const records = new Map([[from, record]])
      return session.arrange(done, { state: session.songs, records, moved: new Map() })
    }
    if (old === to)
      return {
        ...base,
        status: 'ok',
        title: `Pedal goes from ${quote(from)} to the next slot again`,
        notes: [`It leads to ${slotLabel(to)} now`],
        done: `Pedal goes from ${quote(from)} to the next slot`,
        run: lead(null, `${slotLabel(from)}: pedal goes to the next slot`)
      }
    const notes: string[] = []
    if (old !== null) notes.push(`Instead of ${slotLabel(old)} ${quote(old)}`)
    if (pedalTarget(session.recordAt(to)) === from) notes.push('It comes back: the two form a loop')
    return {
      ...base,
      status: 'ok',
      title: `Pedal goes from ${quote(from)} to ${quote(to)}`,
      notes,
      done: `Pedal goes from ${quote(from)} to ${quote(to)}`,
      run: lead(to, `${slotLabel(from)}: pedal goes to ${slotLabel(to)}`)
    }
  }

  function perform(p: Plan): void {
    const top = session.undoStack.at(-1)?.id
    // A song move that waits for a confirmation was worked out for the slots as they were.
    songs.clearMessages()
    const changed = p.run()
    const command = session.undoStack.at(-1)?.id
    const canReturn =
      p.mode === 'pedal' &&
      pedalTarget(session.recordAt(p.from)) === p.to &&
      !session.layout.get(p.to)?.song &&
      pedalTarget(session.recordAt(p.to)) !== p.from
    feedback.value = {
      text: p.done,
      tone: 'ok',
      mode: p.mode,
      slots: p.mode === 'pedal' ? [p.from, p.to] : [...p.names.keys(), ...p.extra],
      command: changed && command !== top ? command : undefined,
      back: canReturn ? { from: p.to, to: p.from } : undefined
    }
  }

  /** Drops a setup. What it does is worked out anew, as anything may have changed meanwhile. */
  function drop(mode: ArrangeMode, from: number, to: number): void {
    asking.value = null
    feedback.value = null
    const p = plan(mode, from, to)
    if (p.status === 'blocked') feedback.value = { text: p.title, tone: 'bad', mode, slots: [] }
    else if (p.status === 'confirm') asking.value = p
    else if (p.status === 'ok') perform(p)
  }

  /** The answer to `asking`. */
  function answer(yes: boolean): void {
    const asked = asking.value
    asking.value = null
    if (!yes || !asked) return
    const p = plan(asked.mode, asked.from, asked.to)
    const lost = (x: Plan): string => x.notes.join()
    if (p.status === 'blocked')
      feedback.value = { text: p.title, tone: 'bad', mode: p.mode, slots: [] }
    // Something else is there now than what was asked about.
    else if (p.status === 'confirm' && lost(p) !== lost(asked)) asking.value = p
    else if (p.status !== 'same') perform(p)
  }

  return { feedback, asking, busy, plan, drop, answer }
})
