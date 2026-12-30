import { describe, expect, it } from 'vitest'
import { diskHealth, gpus, raidHealth, smartNote } from '../src/hardware'
import { inventory } from '../src/agent-protocol'

describe('diskHealth', () => {
  it('reads each disk and says what is wrong in words', () => {
    const disks = diskHealth(
      {
        'smart.sda.healthy': 1,
        'smart.sda.temp': 34,
        'smart.sda.reallocated': 0,
        'smart.sdb.healthy': 1,
        'smart.sdb.reallocated': 8,
        'smart.nvme0.healthy': 0,
        'smart.nvme0.wear_percent': 3,
        'smart.nvme1.healthy': 1,
        'smart.nvme1.wear_percent': 93,
        'smart.mmcblk0.wear_percent': 30,
        'cpu.percent': 5,
      },
      { 'smart.sda.model': 'WDC WD40EFRX', 'smart.nvme0.status': 'failed' },
    )
    expect(disks.map((d) => [d.key, d.status, d.words])).toEqual([
      ['mmcblk0', 'up', '30% worn'],
      ['nvme0', 'down', 'SMART check failed'],
      ['nvme1', 'degraded', '93% worn'],
      ['sda', 'up', 'Healthy'],
      ['sdb', 'degraded', '8 reallocated sectors'],
    ])
    expect(disks.find((d) => d.key === 'sda')).toMatchObject({ model: 'WDC WD40EFRX', temp: 34 })
  })
})

describe('raidHealth', () => {
  it('calls a rebuild a warning and a degraded array down', () => {
    const arrays = raidHealth(
      { 'raid.md0.degraded': 0, 'raid.md1.degraded': 1, 'raid.md1.sync_percent': 12.6, 'raid.md2.degraded': 1 },
      { 'raid.md0.state': 'clean', 'raid.md1.state': 'recovering', 'raid.md2.state': 'degraded' },
    )
    expect(arrays.map((a) => [a.name, a.status, a.words])).toEqual([
      ['md0', 'up', 'Clean'],
      ['md1', 'degraded', 'Rebuilding, 12.6%'],
      ['md2', 'down', 'Degraded'],
    ])
  })
})

describe('gpus', () => {
  it('groups gpu.<id>.* keys', () => {
    expect(
      gpus({ 'gpu.0.percent': 37, 'gpu.0.temp': 52, 'gpu.card1.power_watts': 10 }, { 'gpu.0.name': 'RTX 3060' }),
    ).toEqual([
      { id: '0', name: 'RTX 3060', percent: 37, temp: 52 },
      { id: 'card1', powerWatts: 10 },
    ])
  })
})

describe('smartNote', () => {
  it('explains a missing reading', () => {
    expect(smartNote({ 'agent.smart': 'not installed' })).toMatch(/smartmontools/)
    expect(smartNote({ 'agent.smart': 'ok' })).toBeNull()
    expect(smartNote({})).toBeNull()
  })
})

describe('inventory containers', () => {
  it('accepts portalgoo.* labels and refuses others', () => {
    expect(inventory.safeParse({ containers: [{ name: 'jellyfin', labels: { 'portalgoo.name': 'Jellyfin' } }] }).success).toBe(
      true,
    )
    expect(inventory.safeParse({ containers: [{ name: 'db', labels: { POSTGRES_PASSWORD: 'x' } }] }).success).toBe(false)
  })
})
