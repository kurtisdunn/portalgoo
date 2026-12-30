import { fakeIntegration } from '@portalgoo/core/testing'
import { describe, expect, it } from 'vitest'
import { describeInstanceSeries } from '../src/lib/server/instance-series'

describe('instance series', () => {
  it('labels fields and per-item series from the integration', () => {
    const pts: [number, null, null, null][] = [[60, null, null, null]]
    const r = describeInstanceSeries(fakeIntegration, {
      range: '1h',
      step: 60,
      from: 60,
      to: 60,
      series: [
        { key: 'queued', unit: null, points: pts },
        { key: 'download', unit: null, points: pts },
        { key: 'disk_by_folder.movies', unit: null, points: pts },
        { key: 'other', unit: null, points: pts },
      ],
    })
    expect(r.series.map((s) => ({ ...s, points: undefined }))).toEqual([
      {
        key: 'queued',
        unit: null,
        history: 'queued',
        item: null,
        label: 'Queued',
        format: 'integer',
        aggregate: 'max',
      },
      {
        key: 'download',
        unit: 'B/s',
        history: 'download',
        item: null,
        label: 'Download',
        format: 'bytesPerSecond',
        aggregate: 'avg',
      },
      {
        key: 'disk_by_folder.movies',
        unit: 'B',
        history: 'disk_by_folder',
        item: 'movies',
        label: 'Size by folder: movies',
        format: 'bytes',
        aggregate: 'last',
      },
      {
        key: 'other',
        unit: null,
        history: null,
        item: null,
        label: null,
        format: null,
        aggregate: null,
        points: undefined,
      },
    ])
  })
})
