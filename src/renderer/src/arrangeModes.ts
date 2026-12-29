import type { ArrangeMode } from './stores/arrange'

interface ModeInfo {
  icon: string
  title: string
  short: string
  /** Held while dragging. */
  key: string
  /** On a focused slot. */
  letter: string
  start: (name: string) => string
}

/** How the three ways to drag a setup are named and marked everywhere. */
export const MODES: Record<ArrangeMode, ModeInfo> = {
  swap: {
    icon: '⇄',
    title: 'Move',
    short: 'swap',
    key: '',
    letter: 'M',
    start: (name) => `Drop “${name}” on the slot to change places with`
  },
  copy: {
    icon: '⧉',
    title: 'Duplicate',
    short: 'duplicate',
    key: 'Shift',
    letter: 'C',
    start: (name) => `Drop on the slot to overwrite with a copy of “${name}”`
  },
  pedal: {
    icon: '➜',
    title: 'Pedal goes to',
    short: 'pedal goes to',
    key: 'Ctrl',
    letter: 'P',
    start: (name) => `Drop on the setup that the pedal goes to from “${name}”`
  }
}
