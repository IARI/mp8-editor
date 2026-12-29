/** Plays an update file with Kawai's recommended timing, and checks what the MP8 answers. */
import type { Update } from './codec'

/** Kawai: "Set the playback tempo to 70 BPM, any higher tempo may cause data loss." */
export const BPM = 70
/** How often a packet that arrived damaged is sent again. */
const RETRIES = 5
const ANSWER_MS = 5_000
/** Erasing takes about 30 s. */
const ERASE_ANSWER_MS = 120_000
/** Asks the updater whether it is there. It only answers; Kawai's own start message (40) gets no answer. */
export const QUERY = Uint8Array.of(0xf0, 0x40, 0x7f, 0x70, 0x7f, 0x7f, 0x00, 0x00, 0xf7)

/**
 * Restarts the MP8 out of the updater. Only an updater that was started by our own firmware knows
 * this (restart.s); otherwise it does nothing, and the user has to switch the MP8 off and on.
 */
export const FINISH = Uint8Array.of(
  0xf0,
  0x40,
  0x7f,
  0x70,
  0x7f,
  0x7f,
  0x02,
  0x52,
  0x53,
  0x54,
  0xf7
)

export interface Clock {
  now(): number
  sleep(ms: number): Promise<void>
}
export const realClock: Clock = {
  now: () => performance.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * ok: done. damaged: the checksum was wrong and nothing was written, so the same packet can be
 * sent again. failed: erasing or writing went wrong, and the MP8 no longer accepts data.
 */
export type Answer = 'ok' | 'damaged' | 'failed'

export interface Link {
  send(bytes: Uint8Array): void
  /** The answer to the message sent last, null if none came. Left out: send without checking. */
  answer?(timeoutMs: number): Promise<Answer | null>
}

export class TransferError extends Error {
  constructor(
    message: string,
    /** The MP8 never answered; nothing was erased. */
    readonly unanswered = false
  ) {
    super(message)
  }
}

const msPerTick = (update: Update): number => 60_000 / BPM / update.ticksPerBeat
export const durationMs = (update: Update): number =>
  update.messages[update.messages.length - 1].tick * msPerTick(update)

/**
 * Sends every message in order. The full pause is kept after each message even if the PC stalls,
 * so a delay is never caught up by sending packets faster. With answers, the MP8 is asked first
 * whether it is there, and a message only follows after the MP8 has confirmed the one before. The
 * first message ("start") and the last ("end") have no answer.
 */
export async function play(
  update: Update,
  link: Link,
  onProgress: (sent: number, resent: number) => void = () => {},
  clock: Clock = realClock
): Promise<void> {
  const { messages } = update
  let previous = clock.now()
  let resent = 0
  const pause = async (ms: number): Promise<void> => {
    for (let left; (left = previous + ms - clock.now()) > 0;) await clock.sleep(Math.ceil(left))
  }
  if (link.answer) {
    link.send(QUERY)
    if ((await link.answer(ANSWER_MS)) !== 'ok')
      throw new TransferError('the MP8 does not answer. Nothing was changed on it', true)
    previous = clock.now()
  }
  for (let i = 0; i < messages.length; i++) {
    const gap = (messages[i].tick - (messages[i - 1]?.tick ?? 0)) * msPerTick(update)
    await pause(gap)
    for (let tries = 0; ; tries++) {
      previous = clock.now()
      link.send(messages[i].bytes)
      if (!link.answer || i === 0 || i === messages.length - 1) break
      const answer = await link.answer(i === 1 ? ERASE_ANSWER_MS : ANSWER_MS)
      if (answer === 'ok') break
      // The target has no checksum of its own, so only data can come back as damaged.
      if (answer !== 'damaged' || i < 2 || tries === RETRIES) throw problem(i, answer)
      resent++
      await pause(gap)
    }
    onProgress(i + 1, resent)
  }
}

function problem(i: number, answer: Answer | null): TransferError {
  if (i === 1)
    return new TransferError(
      answer === null
        ? 'the MP8 did not confirm that its memory was erased'
        : 'the MP8 could not erase its memory'
    )
  const packet = `data packet ${i - 1}`
  if (answer === 'failed') return new TransferError(`the MP8 could not write ${packet}`)
  if (answer === 'damaged')
    return new TransferError(`${packet} arrived damaged ${RETRIES + 1} times in a row`)
  // It is unknown whether the packet was written, so sending it again could shift everything.
  return new TransferError(`the MP8 did not confirm ${packet}`)
}
