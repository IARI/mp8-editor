/** The rows of the zone editor and what a folded group says about a zone. */
import { GLOBAL_SECTION, field, formatValue, readField } from '@shared/mp8/layout'
import { partValue, sameParts, sectionOf, type Part } from '@shared/mp8/mirror'

export interface RowDef {
  id: string
  group: string
  label: string
  int?: string
  ext?: string
  /** Setup-wide per-zone field: key prefix, the zone number is appended. */
  zoneField?: string
}

const both = (id: string, group: string, label: string): RowDef => ({
  id,
  group,
  label,
  int: id,
  ext: id
})
const int = (id: string, group: string, label: string): RowDef => ({ id, group, label, int: id })
const ext = (id: string, group: string, label: string): RowDef => ({ id, group, label, ext: id })

/** At the top without a header; they can't be folded away. */
export const ALWAYS = ['Mix', 'Source']

export const ROWS: RowDef[] = [
  both('volume', 'Mix', 'Volume (fader)'),
  both('pan', 'Mix', 'Pan'),
  int('sound', 'Source', 'INT sound'),
  ext('program', 'Source', 'MIDI program'),
  ext('channel', 'Source', 'MIDI channel'),
  both('keyLo', 'Range', 'Key low'),
  both('keyHi', 'Range', 'Key high'),
  both('transpose', 'Range', 'Transpose'),
  both('fineTune', 'Range', 'Fine tune'),
  both('efxSw', 'Effect', 'Effect on'),
  int('efxType', 'Effect', 'Type'),
  int('efxRate', 'Effect', 'Rate (EfR)'),
  both('chorus', 'Effect', 'Depth (EfD)'),
  both('revSw', 'Reverb', 'Reverb on'),
  both('reverb', 'Reverb', 'Depth (RvD)'),
  both('cutoff', 'Tone modify', 'Cutoff'),
  both('attack', 'Tone modify', 'Attack'),
  both('decay', 'Tone modify', 'Decay'),
  both('release', 'Tone modify', 'Release'),
  ...(['A', 'B', 'C', 'D'] as const).flatMap((n): RowDef[] => [
    { id: `ccNum${n}`, group: 'Knobs', label: `Knob ${n} sends`, zoneField: `ccNum${n}` },
    both(`cc${n}`, 'Knobs', `Knob ${n} value`)
  ]),
  both('veloSwType', 'Velocity', 'Velocity switch'),
  both('veloSwValue', 'Velocity', 'Switch value'),
  both('veloComp', 'Velocity', 'Compression'),
  both('veloOffset', 'Velocity', 'Offset'),
  both('solo', 'Solo', 'Solo (mono)'),
  both('soloMode', 'Solo', 'Priority'),
  both('damperSw', 'Pedals & wheels', 'Damper pedal'),
  both('footSw', 'Pedals & wheels', 'Foot switch'),
  both('expSw', 'Pedals & wheels', 'Expression'),
  both('modSw', 'Pedals & wheels', 'Mod wheel'),
  both('benderSw', 'Pedals & wheels', 'Pitch bender'),
  both('bend', 'Pedals & wheels', 'Bend range'),
  int('voicing', 'Piano', 'Voicing'),
  int('damperReso', 'Piano', 'Damper reso.'),
  int('stringReso', 'Piano', 'String reso.'),
  int('keyOff', 'Piano', 'Key-off effect'),
  ext('txKeyboard', 'MIDI out', 'Send notes'),
  ext('prgTx', 'MIDI out', 'Send program'),
  ext('bankTx', 'MIDI out', 'Send bank'),
  ext('volTx', 'MIDI out', 'Send volume'),
  ext('ccTx', 'MIDI out', 'Send controllers'),
  ext('bendTx', 'MIDI out', 'Send bend range')
]

/** Levels and switches whose default is as telling as any other value. */
const NO_NEUTRAL = ['volume', 'efxSw', 'efxType', 'efxRate', 'chorus', 'revSw', 'reverb']

/** The value does nothing special, so it is shown without emphasis. */
export function isNeutral(zone: number, part: Part, key: string, value: number): boolean {
  if (NO_NEUTRAL.includes(key)) return false
  const { def, bit0, special } = field(sectionOf(zone, part), key)
  if (special?.[value] === '—') return true // not set
  return def !== undefined && (bit0 ? def & 1 : def) === value
}

export interface Summary {
  text: string
  /** INT and MIDI say different things. */
  differs: boolean
}

/** What a folded group holds for a zone; `parts` are the parts that are shown. */
export function summarize(rec: Uint8Array, zone: number, group: string, parts: Part[]): Summary {
  const rows = ROWS.filter((r) => r.group === group)
  const shown = parts.filter((p) => rows.some((r) => r[p] || r.zoneField))
  if (!shown.length) return { text: '', differs: false }
  const first = shown[0]
  const val = (key: string, p = first): number => partValue(rec, zone, p, key)
  const text = (key: string, p = first): string =>
    formatValue(field(sectionOf(zone, p), key), val(key, p))
  const differs =
    shown.length === 2 && rows.some((r) => r.int && r.ext && !sameParts(rec, zone, r.int))

  let out: string[] = []
  if (group === 'Effect')
    out = [val('efxSw') ? `${first === 'int' ? text('efxType') : 'On'} ${text('chorus')}` : 'Off']
  else if (group === 'Reverb') out = [val('revSw') ? text('reverb') : 'Off']
  else {
    if (group === 'Range') out.push(`${text('keyLo')}–${text('keyHi')}`)
    for (const r of rows) {
      if (r.id === 'keyLo' || r.id === 'keyHi') continue
      if (r.zoneField) {
        const f = field(GLOBAL_SECTION, `${r.zoneField}${zone}`)
        const v = readField(rec, GLOBAL_SECTION, f)
        if (v !== f.def) out.push(`${r.label} ${formatValue(f, v)}`)
        continue
      }
      if (r.id === 'veloSwValue' && shown.every((p) => !val('veloSwType', p))) continue
      const part = shown.find((p) => r[p] && !isNeutral(zone, p, r[p]!, val(r[p]!, p)))
      if (part) out.push(`${r.label} ${text(r[part]!, part)}`)
    }
    if (!out.length) out = [group === 'MIDI out' ? 'All' : '–']
  }
  return { text: out.join(', '), differs }
}
