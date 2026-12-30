import { describe, expect, it } from 'vitest'
import { toneOf, uptimeDays, uptimeShare } from '../src/uptime'

const D = 86400
const day0 = 1_764_892_800 // a UTC midnight

describe('uptimeDays', () => {
  it('splits changes into days, worst state wins the colour, and asleep time counts for nothing', () => {
    const now = day0 + 2 * D + 12 * 3600 // noon on the third day
    const days = uptimeDays(
      'up',
      [
        { ts: day0 + 6 * 3600, to: 'down' },
        { ts: day0 + 9 * 3600, to: 'up' },
        { ts: day0 + D + 22 * 3600, to: 'asleep' },
        { ts: day0 + 2 * D + 7 * 3600, to: 'up' },
      ],
      now,
      3,
    )
    expect(days.map((d) => [d.from - day0, d.tone, d.up === null ? null : Number(d.up.toFixed(3)), d.downSeconds])).toEqual([
      [0, 'down', 0.875, 3 * 3600],
      [D, 'up', 1, 0],
      [2 * D, 'up', 1, 0],
    ])
    expect(uptimeShare(days)).toBeCloseTo((0.875 + 1 + 1) / 3)
  })

  it('has no data before the first known state', () => {
    const days = uptimeDays('unknown', [{ ts: day0 + D + 3600, to: 'up' }], day0 + D + 7200, 2)
    expect(days.map((d) => d.tone)).toEqual(['unknown', 'up'])
    expect(days[0]!.up).toBeNull()
  })

  it('maps host states and service statuses', () => {
    expect(['up', 'needs-a-look', 'not-responding', 'down', 'asleep', 'x'].map(toneOf)).toEqual([
      'up',
      'degraded',
      'down',
      'down',
      'asleep',
      'unknown',
    ])
  })
})
