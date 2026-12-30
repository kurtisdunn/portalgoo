import { describe, expect, it } from 'vitest'

process.env.TZ = 'Australia/Sydney'
const { formatTick, timeTicks } = await import('../src/series')

describe('timeTicks', () => {
  const now = Date.UTC(2026, 11, 4, 5, 0) / 1000 // Fri 4 Dec 2026, 16:00 in Sydney

  it('puts one tick on each local midnight for 7 days, so no day is labelled twice', () => {
    const ticks = timeTicks(now - 7 * 86400, now, '7d')
    expect(ticks).toHaveLength(7)
    for (const t of ticks) expect(new Date(t * 1000).getHours()).toBe(0)
    const labels = ticks.map((t) => formatTick(t, '7d'))
    expect(new Set(labels).size).toBe(labels.length)
    expect(labels.at(-1)).toBe('Fri 4')
  })

  it('crosses a daylight-saving change without drifting off midnight', () => {
    const start = Date.UTC(2026, 9, 1) / 1000 // early October: Sydney's clocks go forward on 4 Oct
    const ticks = timeTicks(start, start + 7 * 86400, '7d')
    for (const t of ticks) expect(new Date(t * 1000).getHours()).toBe(0)
  })

  it('uses 3-hour steps for 24h, 10 minutes for 1h, every 5th day for 30d and months for 1y', () => {
    const day = timeTicks(now - 86400, now, '24h')
    expect(day.every((t) => new Date(t * 1000).getHours() % 3 === 0 && new Date(t * 1000).getMinutes() === 0)).toBe(
      true,
    )
    expect(day).toHaveLength(8)
    expect(timeTicks(now - 3600, now, '1h')).toHaveLength(7)
    expect(timeTicks(now - 30 * 86400, now, '30d')).toHaveLength(6)
    const year = timeTicks(now - 365 * 86400, now, '1y')
    expect(year).toHaveLength(12)
    expect(year.every((t) => new Date(t * 1000).getDate() === 1)).toBe(true)
  })

  it('stays inside the range and is empty for an empty one', () => {
    const t = timeTicks(now - 86400, now, '24h')
    expect(t[0]!).toBeGreaterThanOrEqual(now - 86400)
    expect(t.at(-1)!).toBeLessThanOrEqual(now)
    expect(timeTicks(now, now, '7d')).toEqual([])
  })
})
