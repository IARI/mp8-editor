import { readFileSync, writeFileSync } from 'fs'
import type { BrowserWindow, Rectangle } from 'electron'

/** Where the window was, saved between sessions. */
export interface WindowState {
  /** Position and size while not maximized. */
  bounds: Rectangle
  maximized: boolean
}

const SAVE_DELAY = 400
/** So much of the title bar must be on a screen that the window can be grabbed there. */
const GRAB = { width: 100, height: 20 }

/** False if the screen that the window was on is gone or has shrunk. */
export function isReachable(b: Rectangle, workAreas: Rectangle[]): boolean {
  return workAreas.some(
    (a) =>
      Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x) >= GRAB.width &&
      b.y >= a.y &&
      b.y + GRAB.height <= a.y + a.height
  )
}

export function parseWindowState(json: string): WindowState | null {
  try {
    const { bounds, maximized } = JSON.parse(json)
    const numbers = [bounds.x, bounds.y, bounds.width, bounds.height]
    if (!numbers.every(Number.isInteger) || bounds.width <= 0 || bounds.height <= 0) return null
    const [x, y, width, height] = numbers
    return { bounds: { x, y, width, height }, maximized: maximized === true }
  } catch {
    return null
  }
}

export function loadWindowState(file: string, workAreas: Rectangle[]): WindowState | null {
  try {
    const state = parseWindowState(readFileSync(file, 'utf8'))
    return state && isReachable(state.bounds, workAreas) ? state : null
  } catch {
    return null // first start
  }
}

/**
 * Puts the window back where it was and keeps the file up to date. Saves shortly after each change,
 * too, as the app may be ended without closing the window.
 */
export function keepWindowState(
  window: BrowserWindow,
  file: string,
  last: WindowState | null
): void {
  // Not as constructor options: those get the size wrong on a second screen with another scale.
  if (last) window.setBounds(last.bounds)
  // Scaled screens round the size. Saving that would let the window grow with every start.
  const applied = window.getNormalBounds()
  const current = (): Rectangle => {
    const b = window.getNormalBounds()
    const untouched = (['x', 'y', 'width', 'height'] as const).every(
      (k) => Math.abs(b[k] - applied[k]) <= 1
    )
    return last && untouched ? last.bounds : b
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const save = (): void => {
    clearTimeout(timer)
    if (window.isDestroyed() || window.isMinimized()) return
    const state: WindowState = { bounds: current(), maximized: window.isMaximized() }
    try {
      writeFileSync(file, JSON.stringify(state))
    } catch (e) {
      console.error('Could not save the window position', e)
    }
  }
  const later = (): void => {
    clearTimeout(timer)
    timer = setTimeout(save, SAVE_DELAY)
  }
  window.on('move', later)
  window.on('resize', later)
  window.on('maximize', later)
  window.on('unmaximize', later)
  window.on('close', save)
}
