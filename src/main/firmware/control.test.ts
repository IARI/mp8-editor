import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'vitest'
import {
  CURRENT_SLOT,
  EDIT_BUFFER,
  FEATURES,
  FOOT_SWITCH,
  PANEL_MODE,
  SETTINGS,
  VERSION,
  setupAddress
} from '../../shared/mp8/memory'
import { setName } from '../../shared/mp8/sysex'
import { MemoryReader } from '../memoryReader'
import { checksum, pack7, unpack7 } from './codec'
import { Mp8Control, type ControlPort } from './control'
import { FINISH, QUERY } from './player'
import { restartRequest } from './requests'

const same = (a: Uint8Array, b: ArrayLike<number>): boolean => Buffer.from(a).equals(Buffer.from(b))
const text = (s: string): Uint8Array => new TextEncoder().encode(s)

/** An MP8: `mode` null is switched off or runs Kawai's firmware. */
class Piano extends EventEmitter implements ControlPort {
  sent: Uint8Array[] = []
  settings: Uint8Array = new Uint8Array(328).fill(5)
  /** Dead until the ports are opened again. */
  stale = false
  staleAfterRestart = false
  slot = 0
  setups = Array.from({ length: 256 }, (_, i) => {
    const r = new Uint8Array(432)
    setName(r, `Setup ${i}`)
    return r
  })
  /** Does not store what it is told to. */
  broken = false
  pedal: string[] = []
  footSw = 1
  panelMode = 1
  constructor(
    public mode: 'running' | 'updater' | null,
    private version = ' V2.15 Editor 5 ',
    private level = 2
  ) {
    super()
  }
  isBusy = (): boolean => false
  getStatus = (): { connected: boolean } => ({ connected: true })
  reopen = (): void => void (this.stale = false)
  private restart(to: 'running' | 'updater'): void {
    this.mode = to
    this.stale = this.staleAfterRestart
  }
  private memory(address: number, length: number): Uint8Array {
    if (address === VERSION) return text(this.version)
    if (address === FEATURES)
      return this.level ? Uint8Array.of(...text('MP8E'), this.level) : new Uint8Array(5).fill(255)
    if (address === CURRENT_SLOT)
      return Uint8Array.of(this.slot >> 5, (this.slot >> 2) & 7, this.slot & 3)
    if (address === PANEL_MODE) return Uint8Array.of(this.panelMode)
    if (address === FOOT_SWITCH) return Uint8Array.of(this.footSw)
    if (address === EDIT_BUFFER + 78) return this.setups[this.slot].slice(78, 80)
    if (address === EDIT_BUFFER + 2) return this.setups[this.slot].slice(2, 16)
    const stored = this.setups.findIndex((_, slot) => setupAddress(slot) === address)
    if (stored >= 0) return this.setups[stored]
    assert.equal(address, SETTINGS)
    return this.settings.slice(0, length)
  }
  async sendRaw(m: Uint8Array): Promise<number> {
    this.sent.push(m)
    if (this.stale) return 0
    if (this.mode === 'updater') {
      if (same(m, QUERY))
        this.emit('sysex', Uint8Array.of(0xf0, 0x40, 0x7f, 0x70, 0x7f, 0x7f, 0x7f, 0, 0xf7))
      if (same(m, FINISH)) this.restart('running')
    } else if (this.mode === 'running' && m[1] === 0x7d) {
      if (m[5] === 1) {
        const address = m.slice(6, 11).reduce((a, b) => a * 128 + b, 0)
        const body = [...m.slice(6, 13), ...pack7(this.memory(address, m[11] * 128 + m[12]))]
        const sum = checksum(Uint8Array.from(body))
        this.emit('sysex', Uint8Array.of(...m.slice(0, 5), 0x11, ...body, sum, 0xf7))
      } else if (same(m, restartRequest(false))) this.restart('running')
      else if (same(m, restartRequest(true))) this.restart('updater')
      else if (m[5] === 4) this.settings = unpack7(m.subarray(6, -2))
      else if (m[5] === 5 && !this.broken) this.setups[m[6] * 128 + m[7]] = m.slice(8, -2)
      else if (m[5] === 6 && m[6] === 0) this.slot = m[7] * 128 + m[8]
      else if (m[5] === 6) {
        this.pedal.push(m[7] ? 'down' : 'up')
        if (m[7]) this.slot++
      }
    }
    return 0
  }
}
const control = (p: Piano): Mp8Control => {
  let t = 0
  return new Mp8Control(p, new MemoryReader(p, 1), {
    now: () => t,
    sleep: async (ms) => void (t += ms)
  })
}

test('tells apart what the MP8 is doing', async () => {
  assert.deepEqual(await control(new Piano('running')).identify(), {
    mode: 'running',
    version: 'V2.15 Editor 5',
    automatic: true,
    remote: true,
    reports: false,
    pedalRoles: false
  })
  assert.deepEqual(await control(new Piano('running', '     V2.15Z     ', 0)).identify(), {
    mode: 'running',
    version: 'V2.15Z',
    automatic: false,
    remote: false,
    reports: false,
    pedalRoles: false
  })
  assert.equal((await control(new Piano('updater')).identify()).mode, 'updater')
  assert.equal((await control(new Piano(null)).identify()).mode, 'silent')
})

test('goes into update mode and back, also when Windows lost the port', async () => {
  const p = new Piano('running')
  p.staleAfterRestart = true
  const c = control(p)
  assert.equal((await c.restart(true)).mode, 'updater')
  assert.equal((await c.restart(false)).mode, 'running')
}, 30_000)

test('never asks an older firmware to restart', async () => {
  const p = new Piano('running', '     V2.15Z     ', 0)
  await assert.rejects(control(p).restart(true), /can't restart by itself/)
  await assert.rejects(control(p).storeSettings(new Uint8Array(328)), /Editor 4 or later/)
  assert.ok(p.sent.every((m) => m[5] === 1 || same(m, QUERY)))
})

test('stores settings exactly, then restarts', async () => {
  const p = new Piano('running')
  const wanted = Uint8Array.from({ length: 328 }, (_, i) => (i * 7) & 0xff)
  await control(p).storeSettings(wanted)
  assert.deepEqual(p.settings, wanted)
  assert.ok(p.sent.some((m) => same(m, restartRequest(false))))
})

test('stores single setups and reads them back', async () => {
  const p = new Piano('running')
  const record = Uint8Array.from({ length: 432 }, (_, i) => (i * 5) & 0x7f)
  await control(p).storeSetups([
    { slot: 188, record },
    { slot: 3, record }
  ])
  assert.deepEqual([p.setups[188], p.setups[3]], [record, record])
  assert.equal(p.setups[189][2], 'S'.charCodeAt(0))
  p.broken = true
  const other = record.map((b) => b ^ 1)
  await assert.rejects(
    control(p).storeSetups([{ slot: 188, record: other }]),
    /did not store 6-8-A/
  )
}, 60_000)

test('knows whether the pedal changes the setup', async () => {
  const steps = async (level: number, footSw: number, byte: number, mode = 1): Promise<boolean> => {
    const p = new Piano('running', ' V2.15 Editor 7 ', level)
    p.footSw = footSw
    p.panelMode = mode
    p.setups[0][78] = byte
    return (await control(p).panel()).pedalSteps
  }
  // Without a choice, a target, never.
  assert.deepEqual(
    [await steps(4, 0, 127), await steps(4, 0, 1), await steps(4, 0, 2)],
    [false, true, false]
  )
  assert.deepEqual(
    [await steps(4, 1, 127), await steps(4, 1, 1), await steps(4, 1, 2)],
    [true, true, false]
  )
  // Older firmware and SOUND mode only know SYSTEM > Foot SW.
  assert.deepEqual([await steps(3, 0, 1), await steps(3, 1, 2)], [false, true])
  assert.deepEqual([await steps(4, 0, 1, 0), await steps(4, 1, 2, 0)], [false, true])
})

test('chooses setups and presses the foot switch', async () => {
  const p = new Piano('running')
  const c = control(p)
  assert.deepEqual(await c.remote({ do: 'choose', slot: 188 }), {
    slot: 188,
    name: 'Setup 188',
    mode: 'setup',
    pedalSteps: true
  })
  assert.equal((await c.remote({ do: 'pedal', press: 'tap' })).slot, 189)
  assert.deepEqual(p.pedal, ['down', 'up'])
  // Editor 4 can't, but can be looked at.
  const old = control(new Piano('running', ' V2.15 Editor 4 ', 1))
  await assert.rejects(old.remote({ do: 'pedal', press: 'tap' }), /Editor 5 or later/)
  assert.equal((await old.remote({ do: 'look' })).slot, 0)
})
