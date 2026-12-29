/** What the MP8's updater answers to each message (F0 40 7F 70 7F 7F <code> 00 F7). */
import type { Answer } from './player'

const HEADER = [0xf0, 0x40, 0x7f, 0x70, 0x7f, 0x7f]
const CODES: Record<number, Answer> = {
  // 7C means "working on it": sent before each erase or write.
  0x7d: 'failed',
  0x7e: 'damaged',
  0x7f: 'ok'
}

export function parseAnswer(m: ArrayLike<number>): Answer | null {
  if (m.length !== 9 || HEADER.some((b, i) => m[i] !== b) || m[7] !== 0 || m[8] !== 0xf7)
    return null
  return CODES[m[6]] ?? null
}

/** Collects answers, so one that arrives before anybody waits for it isn't lost. */
export class Answers {
  private received: Answer[] = []
  private wake: (() => void) | null = null

  add(message: ArrayLike<number>): void {
    const answer = parseAnswer(message)
    if (!answer) return
    this.received.push(answer)
    this.wake?.()
  }

  /** Forgets old answers: call before sending the message whose answer is wanted. */
  clear(): void {
    this.received = []
  }

  /** Null if nothing arrives in time. */
  async next(timeoutMs: number): Promise<Answer | null> {
    if (!this.received.length)
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, timeoutMs)
        this.wake = () => {
          clearTimeout(timer)
          resolve()
        }
      })
    this.wake = null
    return this.received.shift() ?? null
  }
}
