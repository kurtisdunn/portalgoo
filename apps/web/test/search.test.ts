import { describe, expect, it } from 'vitest'
import { answer, matchScore, type SearchAnswer, type SearchData } from '@/lib/search'

const data: SearchData = {
  hosts: [
    {
      id: 'server',
      name: 'Server',
      role: 'Docker host',
      state: 'up',
      pill: 'Up 12 days',
      reason: '',
      agent: true,
      metrics: {
        'cpu.percent': 14,
        'mem.total': 100,
        'mem.available': 39,
        'temp.cpu': 78,
        'disk./.total': 100,
        'disk./.used': 72,
        'disk./srv.total': 1000,
        'disk./srv.used': 840,
        'smart.sda.healthy': 1,
        'smart.sdb.healthy': 0,
        'container.plex.cpu_percent': 3,
        'gpu.0.percent': 37,
      },
      states: { 'container.plex.state': 'running', 'container.old.state': 'exited', 'gpu.0.name': 'RTX 3060' },
    },
    {
      id: 'nas',
      name: 'NAS',
      state: 'not-responding',
      pill: 'Not responding',
      reason: 'Silent since 03:31',
      agent: true,
      metrics: { 'disk./Volumes/Media.total': 100, 'disk./Volumes/Media.used': 91 },
      states: {},
    },
    { id: 'mac', name: 'Mac mini', state: 'asleep', pill: 'Asleep until 07:00', reason: 'Asleep until 07:00', agent: true, metrics: { 'cpu.percent': 99 }, states: {} },
  ],
  tiles: [
    {
      id: '0.0',
      name: 'Plex',
      group: 'Media',
      href: 'https://plex.example.home',
      status: 'up',
      fields: [
        { key: 'streams', label: 'Streams', display: '2' },
        { key: 'movies', label: 'Movies', display: '812' },
      ],
      host: 'server',
    },
    { id: '0.1', name: 'Sonarr', group: 'Media', status: 'down', detail: 'No answer after 8 s', fields: [] },
    { id: '1.0', name: 'Pi-hole', group: 'Network', status: 'degraded', detail: 'Blocking is disabled', fields: [] },
  ],
  links: [{ name: 'Handbook', href: 'https://docs.example.home' }],
  cards: [
    {
      kind: 'backups',
      title: 'Backups',
      summary: '1 down',
      items: [
        { name: 'nightly', status: 'up', detail: 'last ran 3 hours ago' },
        { name: 'offsite', status: 'down', detail: 'failed 2 hours ago' },
      ],
    },
  ],
}

const list = (a: SearchAnswer | undefined) => {
  if (a?.kind !== 'list') throw new Error(`not a list: ${JSON.stringify(a)}`)
  return a
}
const thing = (a: SearchAnswer | undefined) => {
  if (a?.kind !== 'thing') throw new Error(`not a thing: ${JSON.stringify(a)}`)
  return a
}

describe('matchScore', () => {
  it('prefers exact, then prefix, then word prefix, then substring, then letters in order', () => {
    expect(matchScore('Plex', 'plex')).toBe(100)
    expect(matchScore('Plex', 'pl')).toBe(80)
    expect(matchScore('Home Assistant', 'ass')).toBe(60)
    expect(matchScore('Sonarr', 'nar')).toBe(40)
    expect(matchScore('Home Assistant', 'hmst')).toBe(20)
    expect(matchScore('Plex', 'zz')).toBe(0)
  })
})

describe('answer', () => {
  it('with nothing typed, lists what needs attention, worst first', () => {
    const r = answer('', data)
    expect(list(r.answers[0]).items.map((i) => [i.name, i.status])).toEqual([
      ['NAS', 'not-responding'],
      ['Server sdb', 'down'],
      ['Sonarr', 'down'],
      ['Pi-hole', 'degraded'],
    ])
  })

  it('a state lists everything in it with its reason', () => {
    const r = answer('down', data)
    expect(r.understood).toBe('Everything down')
    expect(list(r.answers[0]).items.map((i) => `${i.name}: ${i.words}`)).toEqual([
      'NAS: Silent since 03:31',
      'Server sdb: SMART check failed',
      'Sonarr: No answer after 8 s',
    ])
    expect(list(answer('asleep', data).answers[0]).items.map((i) => i.name)).toEqual(['Mac mini'])
    expect(list(answer("what's wrong?", data).answers[0]).items).toHaveLength(4)
  })

  it('a comparison lists matching readings, worst first, skipping hosts that are asleep', () => {
    const r = answer('disk >80', data)
    expect(r.understood).toBe('Disks over 80%')
    expect(list(r.answers[0]).items.map((i) => [i.name, i.value, i.status])).toEqual([
      ['NAS /Volumes/Media', '91%', 'degraded'],
      ['Server /srv', '84%', 'up'],
    ])
    expect(list(answer('cpu over 50', data).answers[0]).items).toEqual([]) // the Mac is asleep
    expect(list(answer('temp > 70 °C', data).answers[0]).items.map((i) => i.name)).toEqual(['Server CPU'])
    expect(list(answer('ram < 70%', data).answers[0]).items.map((i) => i.value)).toEqual(['61%'])
  })

  it('a name gives a card with live numbers and actions', () => {
    const r = answer('serv', data)
    const a = thing(r.answers[0])
    expect(a).toMatchObject({ title: 'Server', status: 'up', words: 'Up 12 days' })
    expect(a.stats.map((s) => s.label)).toEqual(['CPU', 'RAM', 'Disk', 'Temp'])
    expect(a.actions[0]).toEqual({ label: 'Open machine view', href: '/hosts/server' })
    const plex = thing(answer('plex', data).answers[0])
    expect(plex).toMatchObject({ subtitle: 'Media, on Server', stats: [{ label: 'Streams', value: '2' }, { label: 'Movies', value: '812' }] })
    expect(plex.actions.map((x) => x.label)).toEqual(['Open Plex', 'Open Server'])
    expect(thing(answer('handbook', data).answers[0]).actions[0]).toMatchObject({ external: true })
  })

  it('a name and a metric gives the value and a sparkline', () => {
    const cpu = thing(answer('server cpu', data).answers[0])
    expect(cpu).toMatchObject({ title: 'Server CPU', words: '14%', spark: { hostId: 'server', key: 'cpu.percent', format: 'percent' } })
    expect(thing(answer('server disk', data).answers[0]).spark?.key).toBe('disk./.used')
    expect(thing(answer('plex streams', data).answers[0])).toMatchObject({ title: 'Plex streams', words: '2' })
  })

  it('a kind lists its items', () => {
    expect(list(answer('backups', data).answers[0]).items.map((i) => [i.name, i.status])).toEqual([
      ['offsite', 'down'],
      ['nightly', 'up'],
    ])
    expect(list(answer('containers', data).answers[0]).items.map((i) => [i.name, i.words])).toEqual([
      ['old', 'exited on Server'],
      ['plex', 'running on Server'],
    ])
    expect(list(answer('gpus', data).answers[0]).items[0]).toMatchObject({ name: 'Server RTX 3060', value: '37%' })
    expect(list(answer('disks', data).answers[0]).items.map((i) => i.name)).toEqual(['Server sdb', 'Server sda'])
  })

  it('says nothing matched without inventing answers', () => {
    expect(answer('zzzz', data).answers).toEqual([])
  })
})
