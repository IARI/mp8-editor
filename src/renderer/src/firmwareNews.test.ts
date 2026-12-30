import { describe, expect, it } from 'vitest'
import { firmwareNews, releaseOf } from './firmwareNews'

const changes = [1, 2, 4, 5, 6, 6, 7].map((since, i) => ({ title: `T${i}`, about: '', since }))
const titles = (groups: { title: string }[]): string[] => groups.map((g) => g.title)

describe('firmware news', () => {
  it('reads our release number', () => {
    expect(releaseOf('V2.15 Editor 12')).toBe(12)
    expect(releaseOf('V2.15Y')).toBe(2)
    expect(releaseOf('V2.15')).toBe(0)
  })

  it('separates what the MP8 already has', () => {
    const news = firmwareNews(changes, 'V2.15 Editor 6')
    expect(titles(news.fresh)).toEqual(['Editor 7'])
    expect(titles(news.installed)).toEqual(['Editor 6', 'Editor 5', 'Editor 1 to 4'])
    expect(news.installed.flatMap((g) => g.changes)).toHaveLength(6)
    expect(firmwareNews(changes, 'V2.15 Editor 7').fresh).toEqual([])
  })

  it('counts everything as new for Kawai’s firmware or an MP8 that does not answer', () => {
    for (const version of ['V2.15', null]) {
      const news = firmwareNews(changes, version)
      expect(titles(news.fresh)).toEqual(['Editor 7', 'Editor 6', 'Editor 1 to 5'])
      expect(news.installed).toEqual([])
    }
  })
})
