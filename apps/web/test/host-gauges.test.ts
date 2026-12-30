import { describe, expect, it } from 'vitest'
import { diskGauge, memoryParts } from '@/lib/host-gauges'

describe('disk gauges', () => {
  it('find a mount with a space in its name under the key the agent writes', () => {
    // The agent turns "/Volumes/Decoy HDD" into "disk./Volumes/Decoy_HDD.*"; hosts.yaml names it as it is.
    const metrics = { 'disk./Volumes/Decoy_HDD.total': 2e12, 'disk./Volumes/Decoy_HDD.used': 5e11 }
    const g = diskGauge(metrics, '/Volumes/Decoy HDD')
    expect(g.value).toBeCloseTo(25)
    expect(g.caption).toMatch(/free of/)
    expect(diskGauge(metrics, '/Volumes/Decoy_HDD').value).toBeCloseTo(25)
    expect(diskGauge(metrics, '/nope').value).toBeNull()
  })
})

describe('memory parts', () => {
  const parts = (m: Record<string, number>) => {
    const g = (k: string) => m[k] ?? null
    return { used: memoryParts.used(g), cached: memoryParts.cached(g), free: memoryParts.free(g) }
  }
  it('add up to the total, though available already counts the cache', () => {
    expect(parts({ 'mem.total': 32, 'mem.used': 12, 'mem.available': 19, 'mem.cached': 9 })).toEqual({ used: 12, cached: 9, free: 11 })
  })
  it('work out used from available when the agent has no used', () => {
    expect(parts({ 'mem.total': 32, 'mem.available': 20 })).toEqual({ used: 12, cached: null, free: 20 })
  })
  it('never cache more than is left', () => {
    expect(parts({ 'mem.total': 16, 'mem.used': 10, 'mem.cached': 9 })).toEqual({ used: 10, cached: 6, free: 0 })
  })
})
