import { describe, expect, it } from 'vitest'
import { spreadLabels } from '../src/charts/labels'

const box = { gap: 13, top: 0, bottom: 100 }

describe('spreadLabels', () => {
  it('leaves labels with room where they are', () => {
    expect(spreadLabels([80, 10, 50], box)).toEqual([80, 10, 50])
  })
  it('moves close ones apart, in the order of their lines', () => {
    expect(spreadLabels([52, 50], box)).toEqual([63, 50])
  })
  it('stays inside the chart when lines end at the bottom', () => {
    expect(spreadLabels([99, 100, 100], box)).toEqual([74, 87, 100])
  })
})
