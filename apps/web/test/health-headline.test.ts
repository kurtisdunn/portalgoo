import { describe, expect, it } from 'vitest'
import { overall, type HealthCard } from '@/components/dashboard/health-row'

const card = (items: HealthCard['items']): HealthCard => ({
  kind: 'services',
  title: 'Services',
  status: 'up',
  summary: '',
  items,
  checkedAt: 0,
})

describe('the health panel headline', () => {
  it('says all is well when everything checked is up', () => {
    expect(overall([card([{ name: 'Plex', status: 'up' }, { name: 'Mac', status: 'asleep' }])])).toEqual({
      status: 'up',
      headline: "Everything's working",
    })
  })
  it('names a single problem', () => {
    expect(overall([card([{ name: 'Router', status: 'down' }, { name: 'Plex', status: 'up' }])]).headline).toBe(
      'Router is down',
    )
    expect(overall([card([{ name: 'NAS', status: 'degraded' }])]).headline).toBe('NAS needs a look')
  })
  it('counts several, across cards', () => {
    const r = overall([
      card([{ name: 'A', status: 'down' }, { name: 'B', status: 'down' }]),
      card([{ name: 'C', status: 'degraded' }]),
    ])
    expect(r).toEqual({ status: 'down', headline: '2 things are down and 1 needs a look' })
  })
  it('waits when nothing has been checked yet', () => {
    expect(overall([card([{ name: 'A', status: 'unknown' }])]).headline).toBe('Waiting for the first checks')
    expect(overall([card([])]).headline).toBe('Nothing to check yet')
  })
})
