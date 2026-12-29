import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { diffOffsets, getName, setName, slotLabel } from '@shared/mp8/sysex'
import { pedalTarget, setPedalTarget } from '@shared/mp8/pedal'
import { chainOf, findFits, layoutOf, type Song } from '@shared/mp8/songs'
import {
  leadingTo,
  moveSong,
  overwriteCopy,
  overwritePart,
  swapParts,
  swapSlots,
  swapWithPart,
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
  /** The question for `confirm`. */
  ask?: { title: string; text: string; yes: string; no: string }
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
  /** Offer to add the slot to the song as its next part. */
  add?: { song: string; slot: number; label: string }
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
    for (const slot of [from, to])
      if (session.layout.get(slot)?.guard)
        return blocked(`${slotLabel(slot)} only repeats the last part, against an extra press`)
    if (!song && there) return planSwapPart(base)
    if (!song) {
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
    // Onto a spare template, the song moves. Onto anything else, only this part does.
    if (there || !songs.free[to]) return planSwapPart(base)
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

  /** A part of a song changes places with a setup outside, or with a part of another song. */
  function planSwapPart(base: Plan): Plan {
    const { from, to } = base
    const [a, b] = [session.layout.get(from), session.layout.get(to)]
    if (a && b && a.setup === b.setup)
      return {
        ...base,
        title: `Both are the same setup, linked with each other`,
        notes: ['To make one of them different, duplicate another setup onto it (Shift)'],
        done: 'Nothing changed'
      }
    const plain = (slot: number): string => {
      const p = session.layout.get(slot)
      return `“${p ? session.songs.setups[p.setup].name : session.slotNames[slot]}”`
    }
    const goes = (slot: number, target: number): string => {
      const song = songOf(target)
      return song
        ? `${plain(slot)} becomes part ${session.layout.get(target)!.step! + 1} of “${song.name}”`
        : `${plain(slot)} goes to ${slotLabel(target)}`
    }
    return arranged(
      base,
      swapWithPart(session.songs, from, to, crypto.randomUUID(), session.recordAt),
      `${goes(from, to)}, ${goes(to, from)}`,
      `${plain(from)} ⇄ ${plain(to)}`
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
    const record = copyOf(from)
    const name = `“${getName(record)}”`
    if (songOf(to)) return planCopyToPart(base, blocked, record, name)
    if (session.layout.has(to)) return planCopyToLinked(base, record, name)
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
      confirmOverwrite(plan, quote(to), name)
    }
    if (session.layout.has(from)) plan.notes.push('The copy is separate from the song')
    const leading = leadingTo(to, session.recordAt)
    if (leading.length) plan.notes.push(`The pedal of ${list(leading)} will lead to the copy`)
    return plan
  }

  function confirmOverwrite(plan: Plan, old: string, name: string): void {
    const draft = session.pendingSlots.has(plan.to)
    plan.status = 'confirm'
    plan.notes.push(
      `Overwrites ${old}${draft ? ', with changes not written yet' : ''}. You will be asked first`
    )
    plan.ask = {
      title: `Overwrite ${old} in ${slotLabel(plan.to)}?`,
      text: `It is replaced by a copy of ${name}${draft ? ', and its changes that are not written yet go with it' : ''}. You can undo it, and the MP8 keeps its setup until you write.`,
      yes: 'Overwrite',
      no: 'Keep it'
    }
  }

  /** A linked copy outside of the song: nothing is lost, as the setup lives on in the song. */
  function planCopyToLinked(base: Plan, record: Uint8Array, name: string): Plan {
    const { from, to } = base
    const place = session.layout.get(to)!
    if (session.layout.get(from)?.setup === place.setup)
      return {
        ...base,
        title: `${slotLabel(to)} already holds the same, linked with ${slotLabel(from)}`,
        done: 'Nothing changed'
      }
    const old = `“${place.name}”`
    const change = overwriteCopy(session.songs, to, record, session.recordAt)
    const plan = arranged(
      base,
      change,
      `Copy ${name} to ${slotLabel(to)}`,
      `Copy of ${name} in ${slotLabel(to)}`
    )
    plan.notes.push(`${old} stays in its song, at ${slotLabel(change.stays)}`)
    return plan
  }

  /** Only this part changes; other parts with the same setup keep it. */
  function planCopyToPart(
    base: Plan,
    blocked: (why: string) => Plan,
    record: Uint8Array,
    name: string
  ): Plan {
    const { from, to } = base
    const place = session.layout.get(to)!
    const song = songOf(to)!
    if (place.guard)
      return blocked(`${slotLabel(to)} only repeats the last part, against an extra press`)
    const part = `part ${place.step! + 1} of “${song.name}”`
    const same = session.layout.get(from)?.setup === place.setup
    const old = `“${session.songs.setups[place.setup].name}”`
    const change = overwritePart(session.songs, to, crypto.randomUUID(), record, session.recordAt)
    const plan = arranged(
      base,
      change,
      same ? `Separate ${part} from ${slotLabel(from)}` : `Copy ${name} to ${part}`,
      same ? `${slotLabel(to)} is a separate copy now` : `Copy of ${name} is ${part}`
    )
    // Also if the contents are the same: from now on it can be changed on its own.
    plan.status = 'ok'
    if (same) {
      plan.title = `Separate ${part} from ${slotLabel(from)}`
      plan.done = `${slotLabel(to)} is a separate copy now`
      plan.notes.push('It keeps its sounds, but you can change it on its own')
    } else if (change.stays !== null) plan.notes.push(`${old} stays in ${slotLabel(change.stays)}`)
    else confirmOverwrite(plan, old, name)
    return plan
  }

  /** In a song, the pedal follows the order of the parts, so a new target is a new part. */
  function planPedalInSong(base: Plan, blocked: (why: string) => Plan, song: Song): Plan {
    const { from, to } = base
    const place = session.layout.get(from)!
    if (place.guard)
      return blocked(`${slotLabel(from)} only repeats the last part, against an extra press`)
    const step = place.step!
    const last = step === song.steps.length - 1
    const target = session.layout.get(to)
    /** A song that is on the MP8 only moves after a question. */
    const placed = (start: number | null, plan: Plan): Plan => {
      if (start === null) return blocked(`There is no room for “${song.name}” with one more part`)
      if (start === song.start) return plan
      const where = `“${song.name}” starts at ${slotLabel(start)} then, not at ${slotLabel(song.start!)}`
      return {
        ...plan,
        status: 'confirm',
        notes: [...plan.notes, where],
        ask: {
          title: 'Move the song?',
          text: `It needs more slots in a row than there are at its place. ${where}.`,
          yes: `Move to ${slotLabel(start)}`,
          no: 'Cancel'
        }
      }
    }
    const commit = (act: () => boolean) => (): boolean => {
      if (act()) return true
      if (songs.pendingMove?.song !== song.id) return false
      songs.pendingMove.apply()
      return true
    }
    if (target?.song === song.id) {
      if (!last && target.step === step + 1)
        return { ...base, title: 'The pedal goes there already', done: 'Nothing changed' }
      if (last && target.step === 0 && !target.guard) {
        const loop = !song.loop
        const title = loop
          ? `The pedal goes from the last part of “${song.name}” back to the first`
          : `The pedal leaves “${song.name}” after the last part`
        return placed(songs.placeWithLoop(song, loop), {
          ...base,
          status: 'ok',
          title,
          done: title,
          run: commit(() => songs.setLoop(song, loop))
        })
      }
      return blocked(
        `In “${song.name}”, the pedal follows the order of the parts. Drag a part onto another to swap them`
      )
    }
    const name = target ? `“${session.songs.setups[target.setup].name}”` : quote(to)
    const title = `Add ${name} to “${song.name}” as part ${step + 2}`
    return placed(songs.placeWithSlot(song, to, step + 1), {
      ...base,
      status: 'ok',
      title,
      notes: last ? [] : [`The parts after it follow later by one`],
      done: `${name} is part ${step + 2} of “${song.name}”`,
      run: commit(() => songs.addSlot(song, to, step + 1))
    })
  }

  function planPedal(base: Plan, blocked: (why: string) => Plan): Plan {
    const { from, to } = base
    const song = songOf(from)
    if (song) return planPedalInSong(base, blocked, song)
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
      !session.layout.get(p.from)?.song &&
      pedalTarget(session.recordAt(p.from)) === p.to &&
      !session.layout.get(p.to)?.song &&
      pedalTarget(session.recordAt(p.to)) !== p.from
    feedback.value = {
      text: p.done,
      tone: 'ok',
      mode: p.mode,
      slots: p.mode === 'pedal' ? [p.from, p.to] : [...p.names.keys(), ...p.extra],
      command: changed && command !== top ? command : undefined,
      back: canReturn ? { from: p.to, to: p.from } : undefined,
      add: p.mode === 'copy' ? addOffer(p) : undefined
    }
  }

  /** A copy out of a song, or right behind one, is likely meant to be its next part. */
  function addOffer(p: Plan): Feedback['add'] {
    if (session.layout.has(p.to)) return
    const behind = (s: Song): boolean => s.start !== null && s.start + chainOf(s).length === p.to
    const song = songOf(p.from) ?? songs.list.find(behind)
    if (!song || songs.placeWithSlot(song, p.to) !== song.start) return
    return {
      song: song.id,
      slot: p.to,
      label: `Add as part ${song.steps.length + 1} of “${song.name}”`
    }
  }
  function acceptAdd(): void {
    const add = feedback.value?.add
    const song = songs.list.find((s) => s.id === add?.song)
    if (!add || !song || busy.value) return
    const slots = [add.slot]
    const text = `${quote(add.slot)} is part ${song.steps.length + 1} of “${song.name}”`
    feedback.value = songs.addSlot(song, add.slot)
      ? { text, tone: 'ok', mode: 'copy', slots, command: session.undoStack.at(-1)?.id }
      : { text: songs.error ?? 'It does not fit', tone: 'bad', mode: 'copy', slots: [] }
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

  return { feedback, asking, busy, plan, drop, answer, acceptAdd }
})
