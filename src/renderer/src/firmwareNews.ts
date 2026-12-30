/** Sorts what the editor's firmware adds by release, compared with the one on the MP8. */

export interface FirmwareChange {
  title: string
  about: string
  /** The release that brought it. */
  since: number
}

export interface ReleaseGroup {
  /** "Editor 7", or "Editor 1 to 5" for older ones together. */
  title: string
  changes: FirmwareChange[]
}

export interface FirmwareNews {
  fresh: ReleaseGroup[]
  installed: ReleaseGroup[]
}

/** So many releases get an entry of their own; older ones share one, so the list stays short. */
const OWN_ENTRY = 2

/** Our release number in a version text like "V2.15 Editor 7". X, Y and Z were 1 to 3; 0 = Kawai's. */
export function releaseOf(version: string): number {
  const m = /Editor (\d+)/.exec(version)
  if (m) return Number(m[1])
  const letter = /V2\.15([XYZ])/.exec(version)
  return letter ? 'XYZ'.indexOf(letter[1]) + 1 : 0
}

function byRelease(changes: FirmwareChange[]): ReleaseGroup[] {
  const releases = [...new Set(changes.map((c) => c.since))].sort((a, b) => b - a)
  // A shared entry for a single release would only hide its number.
  const own = releases.length <= OWN_ENTRY + 1 ? releases.length : OWN_ENTRY
  const groups = releases.slice(0, own).map((r) => ({
    title: `Editor ${r}`,
    changes: changes.filter((c) => c.since === r)
  }))
  const rest = releases.slice(own)
  if (rest.length)
    groups.push({
      title: `Editor ${rest.at(-1)} to ${rest[0]}`,
      changes: changes.filter((c) => rest.includes(c.since)).sort((a, b) => b.since - a.since)
    })
  return groups
}

/** `version` is null if the MP8 doesn't say what it runs; then everything counts as new. */
export function firmwareNews(changes: FirmwareChange[], version: string | null): FirmwareNews {
  const has = version ? releaseOf(version) : 0
  return {
    fresh: byRelease(changes.filter((c) => c.since > has)),
    installed: byRelease(changes.filter((c) => c.since <= has))
  }
}
