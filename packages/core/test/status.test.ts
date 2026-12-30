import { describe, expect, it } from 'vitest'
import {
  SILENCE_SECONDS,
  gaugeTone,
  hostPill,
  hostState,
  hostWarnings,
  inScheduleWindow,
  statusLabel,
  tileStatus,
  tokenOf,
  worstStatus,
} from '../src/status'

const at = (hh: number, mm = 0) => new Date(Date.UTC(2026, 11, 1, hh, mm))
const s = (d: Date) => d.getTime() / 1000
const tz = 'UTC'

describe('schedule windows', () => {
  it('matches inside, start inclusive, end exclusive', () => {
    expect(inScheduleWindow(['00:00-12:00'], at(9), tz)).toEqual({ inside: true, until: '12:00' })
    expect(inScheduleWindow(['00:00-12:00'], at(0), tz).inside).toBe(true)
    expect(inScheduleWindow(['00:00-12:00'], at(12), tz).inside).toBe(false)
  })
  it('crosses midnight', () => {
    expect(inScheduleWindow(['22:00-06:00'], at(23), tz)).toEqual({ inside: true, until: '06:00' })
    expect(inScheduleWindow(['22:00-06:00'], at(5, 59), tz).inside).toBe(true)
    expect(inScheduleWindow(['22:00-06:00'], at(6), tz).inside).toBe(false)
  })
  it('handles 24:00 and empty lists', () => {
    expect(inScheduleWindow(['00:00-24:00'], at(23, 59), tz)).toEqual({ inside: true, until: '00:00' })
    expect(inScheduleWindow(undefined, at(1), tz).inside).toBe(false)
  })
  it('uses the given time zone', () => {
    // 09:00 UTC is 20:00 in Sydney (UTC+11 in December)
    expect(inScheduleWindow(['00:00-12:00'], at(9), 'Australia/Sydney').inside).toBe(false)
  })
})

describe('host state', () => {
  const now = at(13)
  it('is up with a recent batch', () => {
    expect(hostState({ now, agent: true, lastSeen: s(now) - 60, timeZone: tz }).state).toBe('up')
  })
  it('is not responding after 3 minutes of silence', () => {
    const r = hostState({ now, agent: true, lastSeen: s(now) - SILENCE_SECONDS, timeZone: tz })
    expect(r.state).toBe('not-responding')
    expect(r.reason).toBe('Silent since 12:57')
  })
  it('is asleep when silent inside a schedule window, with the end time', () => {
    const r = hostState({
      now: at(9),
      agent: true,
      lastSeen: s(at(0, 1)),
      schedule: { asleep: ['00:00-12:00'] },
      timeZone: tz,
    })
    expect(r).toMatchObject({ state: 'asleep', asleepUntil: '12:00' })
    expect(hostPill(r)).toBe('Asleep until 12:00')
  })
  it('stays up inside a schedule window while batches arrive', () => {
    const r = hostState({
      now: at(9),
      agent: true,
      lastSeen: s(at(9)) - 30,
      schedule: { asleep: ['00:00-12:00'] },
      timeZone: tz,
    })
    expect(r.state).toBe('up')
  })
  it('treats any silence as asleep with sleepsOnIdle', () => {
    const r = hostState({ now, agent: true, lastSeen: s(now) - 7200, schedule: { sleepsOnIdle: true }, timeZone: tz })
    expect(r.state).toBe('asleep')
    expect(r.reason).toBe('Asleep, last seen 2 hours ago')
  })
  it('is asleep at once after a sleeping event, before the silence timeout', () => {
    const r = hostState({ now, agent: true, lastSeen: s(now) - 30, sleepingAt: s(now) - 20, timeZone: tz })
    expect(r.state).toBe('asleep')
  })
  it('ignores a sleeping event older than the last batch', () => {
    const r = hostState({ now, agent: true, lastSeen: s(now) - 30, sleepingAt: s(now) - 4000, timeZone: tz })
    expect(r.state).toBe('up')
  })
  it('needs a look when up with warnings', () => {
    const r = hostState({ now, agent: true, lastSeen: s(now), warnings: ['Disk / is 93% full'], timeZone: tz })
    expect(r).toEqual({ state: 'needs-a-look', reason: 'Disk / is 93% full' })
    expect(hostPill(r)).toBe('Needs a look')
  })
  it('is unknown before the first batch', () => {
    expect(hostState({ now, agent: true, timeZone: tz }).state).toBe('unknown')
  })
  it('judges agentless hosts by ping', () => {
    expect(hostState({ now, agent: false, ping: { ok: true, at: s(now) } }).state).toBe('up')
    expect(hostState({ now, agent: false, ping: { ok: false, at: s(now) }, timeZone: tz }).state).toBe('not-responding')
    expect(hostState({ now, agent: false }).state).toBe('unknown')
    expect(
      hostState({
        now: at(9),
        agent: false,
        ping: { ok: false, at: s(at(9)) },
        schedule: { asleep: ['00:00-12:00'] },
        timeZone: tz,
      }).state,
    ).toBe('asleep')
  })
  it('writes the up pill with uptime', () => {
    expect(hostPill({ state: 'up', reason: 'Up' }, 3 * 86400 + 5)).toBe('Up 3 days')
    expect(hostPill({ state: 'up', reason: 'Up' })).toBe('Up')
    expect(hostPill({ state: 'not-responding', reason: '' })).toBe('Not responding')
  })
})

describe('warnings and thresholds', () => {
  it('finds full disks, hot CPUs and failed units', () => {
    expect(
      hostWarnings({
        metrics: {
          'disk./.used': 93,
          'disk./.total': 100,
          'disk./srv.used': 50,
          'disk./srv.total': 100,
          'temp.cpu': 88,
        },
        states: { 'unit.br-backup.result': 'exit-code', 'unit.other.result': 'success' },
      }),
    ).toEqual(['Disk / is 93% full', 'CPU at 88 °C', 'br-backup failed on its last run'])
    expect(hostWarnings({})).toEqual([])
  })
  it('bands gauges', () => {
    expect(gaugeTone('percent', 79)).toBe('up')
    expect(gaugeTone('percent', 80)).toBe('warn')
    expect(gaugeTone('percent', 90)).toBe('down')
    expect(gaugeTone('celsius', 75)).toBe('warn')
    expect(gaugeTone('celsius', 85)).toBe('down')
    expect(gaugeTone('percent', null)).toBe('none')
  })
})

describe('service statuses', () => {
  it('rolls up to the worst', () => {
    expect(worstStatus(['up', 'degraded', 'up'])).toBe('degraded')
    expect(worstStatus(['up', 'down', 'degraded'])).toBe('down')
    expect(worstStatus(['up', 'asleep'])).toBe('asleep')
    expect(worstStatus([])).toBe('unknown')
  })
  it('never shows red for a service on a sleeping host', () => {
    expect(tileStatus('down', 'asleep')).toBe('asleep')
    expect(tileStatus('down', 'up')).toBe('down')
    expect(tileStatus('degraded', 'asleep')).toBe('degraded')
  })
  it('maps to the reserved tokens and words', () => {
    expect(tokenOf('up')).toBe('--status-up')
    expect(tokenOf('degraded')).toBe('--status-warn')
    expect(tokenOf('needs-a-look')).toBe('--status-warn')
    expect(tokenOf('not-responding')).toBe('--status-down')
    expect(tokenOf('unknown')).toBe('--status-asleep')
    expect(statusLabel('not-responding')).toBe('Not responding')
  })
})
