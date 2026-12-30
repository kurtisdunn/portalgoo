import { describe, expect, it } from 'vitest'
import { message, metricReadings, observe, step, type AlertInputs, type AlertStates } from '../src/alerts'
import { alertsFile, type AlertsConfig } from '../src/config/schema'

const T = 1_764_936_000 // 2025-12-05 12:00 UTC

const config = (over: object = {}): AlertsConfig =>
  alertsFile.parse({
    channels: [{ id: 'phone', type: 'ntfy', topic: 'portalgoo' }],
    rules: [
      { id: 'disk', name: 'Disk nearly full', metric: 'disk', above: 90, for: '10m' },
      { id: 'silent', name: 'Host silent', host: 'silent', for: '5m', urgent: true },
      { id: 'backups', name: 'Backups failing', health: 'backups' },
      { id: 'apps', name: 'App down', service: 'down', for: '0s', instances: ['sonarr'] },
    ],
    ...over,
  })

const inputs = (over: Partial<AlertInputs> = {}): AlertInputs => ({
  hosts: [
    {
      id: 'server',
      name: 'Server',
      state: 'up',
      metrics: { 'disk./.total': 100, 'disk./.used': 50, 'disk./srv.total': 100, 'disk./srv.used': 92 },
      states: {},
    },
    { id: 'mac', name: 'Mac', state: 'asleep', metrics: { 'disk./.total': 100, 'disk./.used': 99 }, states: {} },
  ],
  cards: [{ kind: 'backups', title: 'Backups', status: 'up', summary: 'All 2 fine' }],
  instances: [
    { id: 'sonarr', name: 'Sonarr', status: 'up' },
    { id: 'plex', name: 'Plex', status: 'down' },
  ],
  ...over,
})

describe('alerts schema', () => {
  it('reads every rule kind and refuses a metric rule without one limit', () => {
    expect(config().rules.map((r) => r.id)).toEqual(['disk', 'silent', 'backups', 'apps'])
    expect(alertsFile.safeParse({ rules: [{ id: 'x', name: 'X', metric: 'cpu' }] }).success).toBe(false)
    expect(alertsFile.safeParse({ channels: [{ id: 'd', type: 'discord', url: 'https://discord.com/api/webhooks/x' }] }).success).toBe(false)
    expect(alertsFile.safeParse({ channels: [{ id: 'd', type: 'discord', url: { secret: 'discord_hook' } }] }).success).toBe(true)
  })
})

describe('metricReadings', () => {
  it('reads named metrics and key patterns', () => {
    expect(metricReadings('ram', { 'mem.total': 100, 'mem.available': 25 })).toEqual([{ label: 'RAM', value: 75, format: 'percent' }])
    expect(metricReadings('custom.ups.*', { 'custom.ups.charge': 80, 'custom.ups.load': 20, 'custom.upsx.a': 1 }).map((r) => r.label)).toEqual([
      'custom.ups.charge',
      'custom.ups.load',
    ])
  })
})

describe('observe', () => {
  it('makes one observation per subject, marks the asleep ones and keeps to the listed instances', () => {
    const obs = observe(config().rules, inputs())
    expect(obs.filter((o) => o.ruleId === 'disk').map((o) => [o.subject, o.bad, !!o.asleep, o.words])).toEqual([
      ['Server /', false, false, '50% full (over 90%)'],
      ['Server /srv', true, false, '92% full (over 90%)'],
      ['Mac /', true, true, '99% full (over 90%)'],
    ])
    expect(obs.filter((o) => o.ruleId === 'apps').map((o) => o.subject)).toEqual(['Sonarr'])
  })
})

describe('step', () => {
  const run = (states: AlertStates, at: number, i = inputs(), c = config()) => step(c, states, observe(c.rules, i), at)

  it('fires once a problem has lasted `for`, reminds on repeat, and clears once', () => {
    let r = run({}, T)
    expect(r.notices).toEqual([]) // the disk must stay full for 10 minutes
    r = run(r.states, T + 300)
    expect(r.notices).toEqual([])
    r = run(r.states, T + 600)
    expect(r.notices.map((n) => [n.kind, n.subject, n.words])).toEqual([['firing', 'Server /srv', '92% full (over 90%)']])
    expect(r.changed.map((c) => c.state)).toEqual(['firing'])
    r = run(r.states, T + 660)
    expect(r.notices).toEqual([]) // no repeat set

    const cleared = inputs()
    cleared.hosts[0]!.metrics['disk./srv.used'] = 40
    r = run(r.states, T + 720, cleared)
    expect(r.notices.map((n) => [n.kind, n.subject, n.lasted])).toEqual([['cleared', 'Server /srv', 720]])
    expect(r.states).toEqual({})
  })

  it('repeats while it lasts', () => {
    const c = config({ repeat: '1h' })
    let r = run({}, T, inputs(), c)
    r = run(r.states, T + 600, inputs(), c)
    r = run(r.states, T + 600 + 1800, inputs(), c)
    expect(r.notices).toEqual([])
    r = run(r.states, T + 600 + 3600, inputs(), c)
    expect(r.notices.map((n) => n.kind)).toEqual(['reminder'])
  })

  it('holds non-urgent alerts in quiet hours, sends them after, and drops ones that cleared', () => {
    const c = config({ quietHours: '11:00-13:00' }) // T is 12:00 UTC
    let r = step(c, {}, observe(c.rules, inputs()), T, 'UTC')
    r = step(c, r.states, observe(c.rules, inputs()), T + 600, 'UTC')
    expect(r.notices).toEqual([])
    expect(r.changed.map((x) => x.state)).toEqual(['firing'])
    r = step(c, r.states, observe(c.rules, inputs()), T + 3600 + 60, 'UTC') // 13:01
    expect(r.notices.map((n) => n.kind)).toEqual(['firing'])

    // Fired and cleared inside quiet hours: nobody hears about it.
    let q = step(c, {}, observe(c.rules, inputs()), T - 1800, 'UTC')
    q = step(c, q.states, observe(c.rules, inputs()), T - 1200, 'UTC')
    const fine = inputs()
    fine.hosts[0]!.metrics['disk./srv.used'] = 40
    q = step(c, q.states, observe(c.rules, fine), T - 600, 'UTC')
    expect(q.notices).toEqual([])
    expect(q.changed.map((x) => x.state)).toEqual(['cleared'])
  })

  it('sends urgent alerts during quiet hours and never fires for a host asleep on purpose', () => {
    const c = config({ quietHours: '00:00-24:00' })
    const silent = inputs({
      hosts: [{ id: 'server', name: 'Server', state: 'not-responding', metrics: {}, states: {} }],
    })
    let r = step(c, {}, observe(c.rules, silent), T, 'UTC')
    r = step(c, r.states, observe(c.rules, silent), T + 300, 'UTC')
    expect(r.notices.map((n) => [n.ruleId, n.urgent])).toEqual([['silent', true]])
    const asleep = inputs({ hosts: [{ id: 'server', name: 'Server', state: 'asleep', metrics: {}, states: {} }] })
    expect(step(c, {}, observe(c.rules, asleep), T + 900).states).toEqual({})
  })

  it('fires health and service rules at once by default, and clears subjects that went away quietly', () => {
    const bad = inputs({
      cards: [{ kind: 'backups', title: 'Backups', status: 'down', summary: '1 down: offsite' }],
      instances: [{ id: 'sonarr', name: 'Sonarr', status: 'down', detail: 'timeout after 8 s' }],
    })
    const r = run({}, T, bad)
    expect(r.notices.map((n) => `${n.ruleId}: ${n.words}`)).toEqual(['backups: 1 down: offsite', 'apps: down: timeout after 8 s'])
    const gone = step(config({ rules: [] }), r.states, [], T + 60)
    expect(gone.notices).toEqual([])
    expect(gone.changed.map((c) => c.state)).toEqual(['cleared', 'cleared'])
  })
})

describe('message', () => {
  it('reads as plain words', () => {
    const r = step(config(), {}, observe(config().rules, inputs({ instances: [{ id: 'sonarr', name: 'Sonarr', status: 'down' }] })), T)
    const m = message(r.notices[0]!, { title: 'Portalgoo', url: 'https://portalgoo.example.home' })
    expect(m.title).toBe('Sonarr: App down')
    expect(m.body).toBe('Sonarr: down.\nPortalgoo: https://portalgoo.example.home')
  })
})
