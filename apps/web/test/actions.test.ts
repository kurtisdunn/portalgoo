import { describe, expect, it } from 'vitest'
import { enqueueAction, takeActions } from '@/lib/server/agent-actions'
import { magicPacket, wakeMac } from '@/lib/wol'

describe('wake-on-LAN', () => {
  it('builds the magic packet: six 0xFF, then the MAC sixteen times', () => {
    const p = magicPacket('AA:bb:cc:00:11:22')
    expect(p.length).toBe(102)
    expect([...p.subarray(0, 6)]).toEqual([255, 255, 255, 255, 255, 255])
    expect(p.subarray(6, 12).toString('hex')).toBe('aabbcc001122')
    expect(p.subarray(96).toString('hex')).toBe('aabbcc001122')
    expect(() => magicPacket('nope')).toThrow(/isn't a MAC/)
  })

  it('wakes the configured MAC, else the first real one the agent reported', () => {
    expect(wakeMac('aa:aa:aa:aa:aa:aa', [{ mac: 'bb:bb:bb:bb:bb:bb' }])).toBe('aa:aa:aa:aa:aa:aa')
    expect(wakeMac(undefined, [{ mac: '00:00:00:00:00:00' }, { mac: 'bb:bb:bb:bb:bb:bb' }])).toBe('bb:bb:bb:bb:bb:bb')
    expect(wakeMac(undefined, [])).toBeNull()
  })
})

describe('agent actions', () => {
  it('waits for the host, goes out once, merges repeats and expires after 10 minutes', () => {
    const t = 1_000_000
    enqueueAction('srv', { kind: 'restart', container: 'plex' }, t)
    enqueueAction('srv', { kind: 'restart', container: 'plex' }, t + 1000)
    enqueueAction('srv', { kind: 'restart', container: 'sonarr' }, t + 2000)
    expect(takeActions('other', t)).toEqual([])
    expect(takeActions('srv', t + 3000).map((a) => a.container)).toEqual(['plex', 'sonarr'])
    expect(takeActions('srv', t + 3000)).toEqual([])
    enqueueAction('srv', { kind: 'restart', container: 'old' }, t)
    expect(takeActions('srv', t + 11 * 60_000)).toEqual([])
  })
})
