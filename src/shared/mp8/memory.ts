/** Where MP8 firmware 2.15 keeps its data. Checked by reading a real MP8. */
import { RECORD_SIZE, SETUP_COUNT } from './sysex.ts'

/** The setup being played, with unsaved panel edits. */
export const EDIT_BUFFER = 0xe15586
/** MIDI channel from the system settings, 0 = channel 1. Kawai puts it into every dump. */
export const MIDI_CHANNEL = 0xe15855

/** Stored setups: 128 in each of two flash sectors. */
export function setupAddress(slot: number): number {
  if (!Number.isInteger(slot) || slot < 0 || slot >= SETUP_COUNT)
    throw new Error(`${slot} is not a slot`)
  return (slot < 128 ? 0x750000 : 0x760000) + (slot % 128) * RECORD_SIZE
}

/** The stored system settings: 328 bytes, the same in Kawai's 2.15 and in the editor's firmware. */
export const SETTINGS = 0x7f8000
export const SETTINGS_SIZE = 328
/** Version line for the usual hardware, 16 characters. */
export const VERSION = 0xfd1c70
/** The setup that was chosen last: bank, number, variation, one byte each, from 0. */
export const CURRENT_SLOT = 0xe15842
/** 1: SETUP mode, 0: SOUND mode. */
export const PANEL_MODE = 0xe159fc
/** SYSTEM > Foot SW; 1 = Setup+. */
export const FOOT_SWITCH = 0xe1585e
/**
 * "MP8E", then what the editor's own firmware can do (patches.ts). 1: restart, store settings.
 * 2: also store single setups, choose setups, foot switch by remote control.
 * 3: also buttons by remote control, reports of setup changes, next setup on the display, and
 *    playing setups that are not stored.
 * 4: also setups that decide what the foot switch does.
 */
export const FEATURES = 0xfed7f0
