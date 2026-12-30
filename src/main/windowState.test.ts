import { describe, expect, it } from 'vitest'
import { isReachable, parseWindowState } from './windowState'

const main = { x: 0, y: 0, width: 1920, height: 1040 }
const left = { x: -2560, y: 0, width: 2560, height: 1400 }
const at = (x: number, y: number): { x: number; y: number; width: number; height: number } => ({
  x,
  y,
  width: 1600,
  height: 960
})

describe('window state', () => {
  it('accepts a window on any screen, also partly outside', () => {
    expect(isReachable(at(100, 50), [main])).toBe(true)
    expect(isReachable(at(-2000, 50), [main, left])).toBe(true)
    expect(isReachable(at(1700, 900), [main])).toBe(true)
  })

  it('refuses a window that could not be grabbed', () => {
    expect(isReachable(at(-2000, 50), [main])).toBe(false)
    expect(isReachable(at(1900, 50), [main])).toBe(false)
    expect(isReachable(at(100, 1035), [main])).toBe(false)
    expect(isReachable(at(100, -200), [main])).toBe(false)
  })

  it('reads what it can use and ignores the rest', () => {
    const state = { bounds: at(1, 2), maximized: true }
    expect(parseWindowState(JSON.stringify(state))).toEqual(state)
    for (const bad of ['', '{}', '{"bounds":{"x":1}}', 'null'])
      expect(parseWindowState(bad)).toBeNull()
  })
})
