import { describe, expect, it } from 'vitest'
import { panelOf } from '../src/panel'

describe('panelOf', () => {
  it('reads stats, tables and charts', () => {
    const p = panelOf({
      panel: {
        sections: [
          { kind: 'stats', title: 'Gateway', stats: [{ label: 'CPU', value: 12, format: 'percent', tone: 'ok' }] },
          {
            kind: 'table',
            title: 'Devices',
            wide: true,
            columns: [{ label: 'Name' }, { label: 'Clients', format: 'integer' }],
            rows: [{ cells: ['AP', 3], tone: 'warn' }],
          },
          { kind: 'chart', title: 'Ping', history: ['latency'], style: 'line' },
        ],
      },
    })
    expect(p).toEqual({
      sections: [
        { kind: 'stats', title: 'Gateway', stats: [{ label: 'CPU', value: 12, format: 'percent', tone: 'ok' }] },
        {
          kind: 'table',
          title: 'Devices',
          wide: true,
          columns: [{ label: 'Name' }, { label: 'Clients', format: 'integer' }],
          rows: [{ cells: ['AP', 3], tone: 'warn' }],
        },
        { kind: 'chart', title: 'Ping', history: ['latency'], style: 'line' },
      ],
    })
  })

  it('drops what it cannot use instead of failing', () => {
    expect(panelOf(undefined)).toBeNull()
    expect(panelOf({ throughput: {} })).toBeNull()
    const p = panelOf({
      panel: {
        sections: [
          { kind: 'stats', stats: [] },
          { kind: 'mystery', title: 'X' },
          { kind: 'stats', title: 'S', stats: [{ label: 'A', value: { nested: true }, format: 'nope', tone: 'loud' }, { value: 1 }] },
          { kind: 'table', title: 'T', columns: [{ label: 'A' }, { label: 'B' }], rows: [{ cells: ['x'] }, 'junk'] },
          { kind: 'chart', title: 'C', history: [] },
        ],
      },
    })
    expect(p).toEqual({
      sections: [
        { kind: 'stats', title: 'S', stats: [{ label: 'A', value: null }] },
        { kind: 'table', title: 'T', columns: [{ label: 'A' }, { label: 'B' }], rows: [{ cells: ['x', null] }] },
      ],
    })
  })
})
