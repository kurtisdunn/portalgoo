import type { IngestRequest } from '@portalgoo/core/agent-protocol'
import { sql } from 'kysely'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  connect,
  createAgentToken,
  findAgentToken,
  getAgentToken,
  getHostSnapshot,
  getState,
  historyStats,
  lateMarks,
  ingestAgentRequest,
  listAgentTokens,
  migrateToLatest,
  prune,
  queryEvents,
  querySeries,
  rangeWindow,
  revokeAgentToken,
  rollup,
  seriesIds,
  syncRawTableLogging,
  touchAgentToken,
  unitForKey,
  writeEvents,
  writeEventsMany,
  writeSamplesMany,
  writeSamples,
  type Connection,
} from '../src'

const URL = process.env.TEST_DATABASE_URL ?? 'file::memory:'
let conn: Connection

/** 1 Dec 2025 12:00 UTC: a whole hour and a whole 15 minutes. */
const T0 = 1_764_590_400
const DAY = 86_400
const host = { kind: 'host' as const, id: 'server' }
const HISTORY_TABLES = [
  'agent_tokens',
  'host_snapshots',
  'events',
  'samples_1h',
  'samples_15m',
  'samples_raw',
  'series',
]

beforeAll(async () => {
  conn = connect(URL)
  await migrateToLatest(conn)
})
afterAll(async () => {
  await conn.destroy()
})
beforeEach(async () => {
  for (const t of HISTORY_TABLES) await conn.db.deleteFrom(t as 'series').execute()
  await conn.db.deleteFrom('jobs_state').execute()
  seriesIds.clear()
})

const req = (batches: IngestRequest['batches'], extra: Partial<IngestRequest> = {}): IngestRequest => ({
  agent: { version: '0.1.0', os: 'linux', arch: 'amd64' },
  batches,
  ...extra,
})
const opts = (now: number) => ({ now, rawRetentionSeconds: 2 * DAY })

async function rawRows() {
  return conn.db
    .selectFrom('samples_raw')
    .innerJoin('series', 'series.id', 'samples_raw.series_id')
    .select(['series.key', 'samples_raw.ts', 'samples_raw.value'])
    .orderBy('series.key')
    .orderBy('samples_raw.ts')
    .execute()
}

async function rollupRows(table: 'samples_15m' | 'samples_1h', key: string) {
  const rows = await conn.db
    .selectFrom(table)
    .innerJoin('series', 'series.id', `${table}.series_id`)
    .select([
      `${table}.ts as ts`,
      `${table}.avg as avg`,
      `${table}.min as min`,
      `${table}.max as max`,
      `${table}.count as count`,
    ])
    .where('series.key', '=', key)
    .orderBy(`${table}.ts`)
    .execute()
  return rows.map((r) => ({
    ts: Number(r.ts),
    avg: Number(r.avg),
    min: Number(r.min),
    max: Number(r.max),
    count: Number(r.count),
  }))
}

/** Puts raw samples straight in for one key: values[i] at start + i minutes. */
async function seedRaw(
  key: string,
  start: number,
  values: number[],
  source: { kind: 'host' | 'instance'; id: string } = host,
) {
  const [id] = [...(await seriesIds.resolve(conn, source, [key], start)).values()]
  const rows = values.map((value, i) => ({ series_id: id!, ts: start + i * 60, value }))
  for (let i = 0; i < rows.length; i += 5000)
    await conn.db
      .insertInto('samples_raw')
      .values(rows.slice(i, i + 5000))
      .execute()
  return id!
}

describe(`history (${URL.split(':')[0]})`, () => {
  it('creates the raw table unlogged on Postgres and switches it with the setting', async () => {
    if (conn.dialect !== 'postgres') {
      expect(await syncRawTableLogging(conn, true)).toBe(false)
      return
    }
    const persistence = async () =>
      (
        await sql<{ p: string }>`select relpersistence as p from pg_class where relname = 'samples_raw'`.execute(
          conn.db,
        )
      ).rows[0]!.p
    expect(await persistence()).toBe('u')
    expect(await syncRawTableLogging(conn, true)).toBe(false)
    expect(await syncRawTableLogging(conn, false)).toBe(true)
    expect(await persistence()).toBe('p')
    expect(await syncRawTableLogging(conn, true)).toBe(true)
    expect(await persistence()).toBe('u')
  })

  it('creates, finds, touches and revokes agent tokens', async () => {
    const a = await createAgentToken(conn, 'server', 'admin@example.home')
    expect(a.token).toMatch(/^hgr_ag_[A-Za-z0-9_-]{43}$/)
    expect(a.hint).toBe(a.token.slice(0, 11) + '…')
    const found = await findAgentToken(conn, a.token)
    expect(found).toEqual({ id: a.id, hostId: 'server', lastUsedAt: null })
    expect(await findAgentToken(conn, a.token.slice(0, -1) + (a.token.endsWith('A') ? 'B' : 'A'))).toBeNull()
    expect(await findAgentToken(conn, 'not-a-token')).toBeNull()
    const stored = await conn.db.selectFrom('agent_tokens').selectAll().executeTakeFirstOrThrow()
    expect(JSON.stringify(stored)).not.toContain(a.token.slice(7))

    await touchAgentToken(conn, a.id, null, T0)
    await touchAgentToken(conn, a.id, T0, T0 + 60) // within the hour: no write
    expect((await findAgentToken(conn, a.token))!.lastUsedAt).toBe(T0)

    expect(await revokeAgentToken(conn, a.id)).toBe(true)
    expect(await revokeAgentToken(conn, a.id)).toBe(false)
    expect(await findAgentToken(conn, a.token)).toBeNull()
    const list = await listAgentTokens(conn, 'server')
    expect(list).toHaveLength(1)
    expect(list[0]!.revokedAt).toBeGreaterThan(0)
    expect(await listAgentTokens(conn, 'other')).toEqual([])
  })

  it('review nit: a new token reads unused even when the host already sends with an older one', async () => {
    const a = await createAgentToken(conn, 'server')
    await touchAgentToken(conn, a.id, null, T0)
    await ingestAgentRequest(conn, 'server', req([{ ts: T0, metrics: { 'cpu.percent': 1 } }]), opts(T0 + 61))
    const b = await createAgentToken(conn, 'server')
    expect((await getAgentToken(conn, b.id))!.lastUsedAt).toBeNull()
    expect((await getAgentToken(conn, a.id))!.lastUsedAt).toBe(T0)
  })

  it('records a disk failing its SMART check and an array degrading as events, once each', async () => {
    const healthy = { 'smart.sda.status': 'passed', 'raid.md0.state': 'clean' }
    await ingestAgentRequest(conn, 'server', req([{ ts: T0, metrics: { 'smart.sda.healthy': 1 }, states: healthy }]), opts(T0 + 61))
    await ingestAgentRequest(
      conn,
      'server',
      req([
        { ts: T0 + 60, metrics: { 'smart.sda.healthy': 0 }, states: { 'smart.sda.status': 'failed', 'raid.md0.state': 'degraded' } },
        { ts: T0 + 120, metrics: { 'smart.sda.healthy': 0 }, states: { 'smart.sda.status': 'failed', 'raid.md0.state': 'degraded' } },
      ]),
      opts(T0 + 181),
    )
    const ev = await queryEvents(conn, host, '1h', T0 + 200)
    expect(ev.events.map((e) => [e.kind, e.ts, e.data])).toEqual(
      expect.arrayContaining([
        ['disk', T0 + 60, { name: 'sda', from: 'passed', to: 'failed' }],
        ['raid', T0 + 60, { name: 'md0', from: 'clean', to: 'degraded' }],
      ]),
    )
    expect(ev.events).toHaveLength(2)
  })

  it('stores how an action went, with its details, once even when the request is resent', async () => {
    const action = { id: 'a1', kind: 'restart' as const, target: 'plex', ok: false, message: 'Docker refused (HTTP 403)' }
    const body = req([{ ts: T0, metrics: { 'cpu.percent': 1 } }], { events: [{ kind: 'action', ts: T0 + 30, action }] })
    await ingestAgentRequest(conn, 'server', body, opts(T0 + 61))
    await ingestAgentRequest(conn, 'server', body, opts(T0 + 62))
    const ev = await queryEvents(conn, host, '1h', T0 + 100)
    expect(ev.events.filter((e) => e.kind === 'action').map((e) => e.data)).toEqual([action])
  })

  it('stores each finished unit run once, two units ending in the same second as two runs', async () => {
    const restic = {
      snapshot: '01234567',
      filesNew: 3,
      filesChanged: 1,
      filesUnmodified: 90,
      filesProcessed: 94,
      bytesProcessed: 5_000_000,
      dataAdded: 2_000_000,
      dataAddedPacked: 1_000_000,
      durationSeconds: 50,
    }
    const end = T0 + 40
    const raid = { unit: 'br-backup-raid', result: 'success', start: end - 60, end, exitCode: 0, restic: [restic], log: ['ok'] }
    const gdrive = { unit: 'br-backup', result: 'exit-code', start: 0, end, exitCode: 1, log: ['restic: Fatal: oops'] }
    const body = req([{ ts: T0, metrics: { 'cpu.percent': 1 } }], {
      events: [
        { kind: 'run', ts: end, run: raid },
        { kind: 'run', ts: end, run: gdrive },
      ],
    })
    await ingestAgentRequest(conn, 'server', body, opts(T0 + 61))
    await ingestAgentRequest(conn, 'server', body, opts(T0 + 62))
    const runs = (await queryEvents(conn, host, '1h', T0 + 100)).events.filter((e) => e.kind === 'run')
    expect(runs.map((e) => e.data).sort((a, b) => String((a as { name: string }).name).localeCompare((b as { name: string }).name))).toEqual([
      { name: 'br-backup', result: 'exit-code', start: 0, end, exitCode: 1, log: ['restic: Fatal: oops'], durationSeconds: null },
      { name: 'br-backup-raid', result: 'success', start: end - 60, end, exitCode: 0, restic: [restic], log: ['ok'], durationSeconds: 60 },
    ])
    expect(runs.every((e) => e.ts === end)).toBe(true)
  })

  it('keeps the labelled containers of the inventory for Docker discovery', async () => {
    const containers = [{ name: 'jellyfin', labels: { 'portalgoo.name': 'Jellyfin', 'portalgoo.type': 'jellyfin' } }]
    await ingestAgentRequest(
      conn,
      'server',
      req([{ ts: T0, metrics: { 'cpu.percent': 1 } }], { inventory: { os: 'Linux', containers } }),
      opts(T0 + 61),
    )
    expect((await getHostSnapshot(conn, 'server'))!.data.inventory?.containers).toEqual(containers)
  })

  it('ingests batches with one insert, a snapshot and events for state changes only', async () => {
    const r1 = await ingestAgentRequest(
      conn,
      'server',
      req(
        [
          { ts: T0, metrics: { 'cpu.percent': 10, 'mem.used': 6e9 }, states: { 'container.plex.state': 'running' } },
          {
            ts: T0 + 60,
            metrics: { 'cpu.percent': 20, 'mem.used': 6.5e9 },
            states: { 'container.plex.state': 'running' },
          },
        ],
        { inventory: { os: 'Linux', cores: 8 }, events: [{ kind: 'starting', ts: T0 + 5 }] },
      ),
      opts(T0 + 125),
    )
    expect(r1).toMatchObject({ samples: 4, dropped: [], rejectedBatches: 0, events: 1, first: true })
    expect((await rawRows()).map((r) => [r.key, Number(r.ts), Number(r.value)])).toEqual([
      ['cpu.percent', T0, 10],
      ['cpu.percent', T0 + 60, 20],
      ['mem.used', T0, 6e9],
      ['mem.used', T0 + 60, 6.5e9],
    ])
    const units = await conn.db.selectFrom('series').select(['key', 'unit']).orderBy('key').execute()
    expect(units).toEqual([
      { key: 'cpu.percent', unit: '%' },
      { key: 'mem.used', unit: 'B' },
    ])

    // A resend of the same minute plus a new one: duplicates are ignored, the container stopping is an event.
    const r2 = await ingestAgentRequest(
      conn,
      'server',
      req([
        { ts: T0 + 60, metrics: { 'cpu.percent': 99 }, states: { 'container.plex.state': 'running' } },
        {
          ts: T0 + 120,
          metrics: { 'cpu.percent': 30 },
          states: { 'container.plex.state': 'exited', 'vm.ha.state': 'running' },
        },
      ]),
      opts(T0 + 185),
    )
    expect(r2).toMatchObject({ samples: 2, events: 1, first: false })
    const cpu = (await rawRows()).filter((r) => r.key === 'cpu.percent').map((r) => Number(r.value))
    expect(cpu).toEqual([10, 20, 30])

    const snap = (await getHostSnapshot(conn, 'server'))!
    expect(snap.ts).toBe(T0 + 120)
    expect(snap.receivedAt).toBe(T0 + 185)
    expect(snap.data.metrics).toEqual({ 'cpu.percent': 30 })
    expect(snap.data.states).toEqual({ 'container.plex.state': 'exited', 'vm.ha.state': 'running' })
    expect(snap.data.inventory).toEqual({ os: 'Linux', cores: 8 })
    expect(snap.data.inventoryAt).toBe(T0 + 125)

    const ev = await queryEvents(conn, host, '1h', T0 + 200)
    expect(ev.events.map((e) => [e.kind, e.ts, e.data])).toEqual([
      ['container', T0 + 120, { name: 'plex', from: 'running', to: 'exited' }],
      ['starting', T0 + 5, null],
    ])

    // A late batch older than the snapshot goes to history only.
    await ingestAgentRequest(
      conn,
      'server',
      req([{ ts: T0 - 60, metrics: { 'cpu.percent': 5 }, states: {} }]),
      opts(T0 + 245),
    )
    const after = (await getHostSnapshot(conn, 'server'))!
    expect(after.ts).toBe(T0 + 120)
    expect(after.data.states['vm.ha.state']).toBe('running')
  })

  it("keeps a custom collector's words between its runs, and drops them when the agent restarts", async () => {
    const run1 = { 'container.plex.state': 'running', 'custom.raid.status': 'Online' }
    await ingestAgentRequest(
      conn,
      'server',
      req([{ ts: T0, metrics: { 'custom.raid.online': 1 }, states: run1 }]),
      opts(T0 + 60),
    )
    // The next minute: the collector didn't run, the container states did.
    await ingestAgentRequest(
      conn,
      'server',
      req([{ ts: T0 + 60, metrics: { 'cpu.percent': 2 }, states: { 'container.plex.state': 'exited' } }]),
      opts(T0 + 120),
    )
    expect((await getHostSnapshot(conn, 'server'))!.data.states).toEqual({
      'custom.raid.status': 'Online',
      'container.plex.state': 'exited',
    })
    await ingestAgentRequest(
      conn,
      'server',
      req([{ ts: T0 + 120, metrics: { 'cpu.percent': 3 }, states: { 'container.plex.state': 'running' } }], {
        events: [{ kind: 'starting', ts: T0 + 121 }],
      }),
      opts(T0 + 180),
    )
    expect((await getHostSnapshot(conn, 'server'))!.data.states).toEqual({ 'container.plex.state': 'running' })
  })

  it('caps cardinality, rejects batches with a wrong clock, and keeps custom keys between batches', async () => {
    const metrics: Record<string, number> = { 'custom.raid.ok': 1 }
    for (let i = 0; i < 450; i++) metrics[`m.k${String(i).padStart(3, '0')}`] = i
    const r = await ingestAgentRequest(
      conn,
      'server',
      req([
        { ts: T0 - 3 * DAY, metrics: { 'cpu.percent': 1 } },
        { ts: T0 + DAY, metrics: { 'cpu.percent': 1 } },
        { ts: T0, metrics },
      ]),
      opts(T0 + 60),
    )
    expect(r.samples).toBe(400)
    expect(r.dropped).toHaveLength(51)
    expect(r.dropped[0]).toBe('m.k399')
    expect(r.rejectedBatches).toBe(2)
    const snap = (await getHostSnapshot(conn, 'server'))!
    expect(snap.data.warnings).toMatchObject({ rejectedBatches: 2, rejectedAt: T0 + 60 })
    expect(snap.data.warnings!.droppedKeys).toHaveLength(50)

    await ingestAgentRequest(conn, 'server', req([{ ts: T0 + 60, metrics: { 'cpu.percent': 2 } }]), opts(T0 + 120))
    expect((await getHostSnapshot(conn, 'server'))!.data.metrics).toEqual({ 'custom.raid.ok': 1, 'cpu.percent': 2 })
    await ingestAgentRequest(
      conn,
      'server',
      req([{ ts: T0 + 120, metrics: { 'cpu.percent': 3 } }], { events: [{ kind: 'starting', ts: T0 + 121 }] }),
      opts(T0 + 180),
    )
    expect((await getHostSnapshot(conn, 'server'))!.data.metrics).toEqual({ 'cpu.percent': 3 })
  })

  it('calls the first batch first even after an inventory-only request', async () => {
    const r0 = await ingestAgentRequest(
      conn,
      'server',
      req([], { events: [{ kind: 'starting', ts: T0 }] }),
      opts(T0 + 1),
    )
    expect(r0.first).toBe(false)
    const r1 = await ingestAgentRequest(
      conn,
      'server',
      req([{ ts: T0, metrics: { 'mem.used': 926658916352 } }]),
      opts(T0 + 61),
    )
    expect(r1.first).toBe(true)
    const r2 = await ingestAgentRequest(
      conn,
      'server',
      req([{ ts: T0 + 60, metrics: { 'mem.used': 1 } }]),
      opts(T0 + 121),
    )
    expect(r2.first).toBe(false)
    const q = await querySeries(conn, host, ['mem.used'], '1h', T0 + 121)
    expect(q.series[0]!.points.find((p) => p[0] === T0)).toEqual([T0, 926658916352, 926658916352, 926658916352])
  })

  it('records a sleep notice so the host reads as asleep, and waking up again', async () => {
    await ingestAgentRequest(conn, 'server', req([{ ts: T0, metrics: { 'cpu.percent': 1 } }]), opts(T0 + 61))
    await ingestAgentRequest(
      conn,
      'server',
      req([{ ts: T0 + 60, metrics: { 'cpu.percent': 2 } }], { events: [{ kind: 'sleeping', ts: T0 + 130 }] }),
      opts(T0 + 131),
    )
    let s = (await getHostSnapshot(conn, 'server'))!
    expect(s.sleepingAt).toBe(T0 + 131) // stamped with the server's clock
    expect(s.receivedAt).toBe(T0 + 131)
    expect(s.sleepingAt! >= s.receivedAt!).toBe(true)
    await ingestAgentRequest(conn, 'server', req([{ ts: T0 + 600, metrics: { 'cpu.percent': 3 } }]), opts(T0 + 661))
    s = (await getHostSnapshot(conn, 'server'))!
    expect(s.receivedAt! > s.sleepingAt!).toBe(true)
  })

  it('review 1: a sleep notice queued before a sleep and sent after waking with fresh batches reads up', async () => {
    await ingestAgentRequest(conn, 'server', req([{ ts: T0, metrics: { 'cpu.percent': 1 } }]), opts(T0 + 61))
    // The agent's sleep notice didn't get through; after waking it sends it with newer batches.
    await ingestAgentRequest(
      conn,
      'server',
      req(
        [
          { ts: T0 + 3600, metrics: { 'cpu.percent': 2 } },
          { ts: T0 + 3660, metrics: { 'cpu.percent': 3 } },
        ],
        { events: [{ kind: 'sleeping', ts: T0 + 100 }] },
      ),
      opts(T0 + 3725),
    )
    const s = (await getHostSnapshot(conn, 'server'))!
    expect(s.receivedAt).toBe(T0 + 3725)
    expect(s.sleepingAt == null || s.sleepingAt < s.receivedAt!).toBe(true)
    // A notice newer than its batches still reads asleep, whatever the agent's clock says.
    await ingestAgentRequest(
      conn,
      'server',
      req([{ ts: T0 + 3720, metrics: { 'cpu.percent': 4 } }], { events: [{ kind: 'sleeping', ts: T0 + 9_000 }] }),
      opts(T0 + 3790),
    )
    const t = (await getHostSnapshot(conn, 'server'))!
    expect(t.sleepingAt! >= t.receivedAt!).toBe(true)
  })

  it('review 4: a resent request writes its agent events once', async () => {
    const body = req([{ ts: T0, metrics: { 'cpu.percent': 1 } }], { events: [{ kind: 'starting', ts: T0 + 3 }] })
    await ingestAgentRequest(conn, 'server', body, opts(T0 + 61))
    await ingestAgentRequest(conn, 'server', body, opts(T0 + 75))
    const ev = await queryEvents(conn, host, '1h', T0 + 100)
    expect(ev.events.filter((e) => e.kind === 'starting')).toHaveLength(1)
  })

  it('review 5: batches older than the rollup lookback still reach the 15m and 1h tables', async () => {
    await ingestAgentRequest(conn, 'server', req([{ ts: T0, metrics: { 'cpu.percent': 10 } }]), opts(T0 + 61))
    await rollup(conn, T0 + 3 * 3600)
    // Three hours later a buffered batch from 12:20 arrives (inside history.raw, outside the 75-minute lookback).
    await ingestAgentRequest(
      conn,
      'server',
      req([{ ts: T0 + 1200, metrics: { 'cpu.percent': 30 } }]),
      opts(T0 + 3 * 3600 + 30),
    )
    await rollup(conn, T0 + 3 * 3600 + 300)
    expect(await rollupRows('samples_15m', 'cpu.percent')).toEqual([
      { ts: T0, avg: 10, min: 10, max: 10, count: 1 },
      { ts: T0 + 900, avg: 30, min: 30, max: 30, count: 1 },
    ])
    expect(await rollupRows('samples_1h', 'cpu.percent')).toEqual([{ ts: T0, avg: 20, min: 10, max: 30, count: 2 }])
  })

  it('review 6: a batch without states keeps the snapshot states, and the next change is an event', async () => {
    await ingestAgentRequest(
      conn,
      'server',
      req([{ ts: T0, metrics: { 'cpu.percent': 1 }, states: { 'container.plex.state': 'running' } }]),
      opts(T0 + 61),
    )
    await ingestAgentRequest(conn, 'server', req([{ ts: T0 + 60, metrics: { 'cpu.percent': 1 } }]), opts(T0 + 121))
    expect((await getHostSnapshot(conn, 'server'))!.data.states).toEqual({ 'container.plex.state': 'running' })
    await ingestAgentRequest(
      conn,
      'server',
      req([{ ts: T0 + 120, metrics: { 'cpu.percent': 1 }, states: { 'container.plex.state': 'exited' } }]),
      opts(T0 + 181),
    )
    const ev = await queryEvents(conn, host, '1h', T0 + 200)
    expect(ev.events.map((e) => e.kind)).toEqual(['container'])
  })

  it('review nit: rollup row counts are exact on every dialect', async () => {
    await seedRaw(
      'cpu.percent',
      T0,
      Array.from({ length: 30 }, (_, i) => i),
    )
    const first = await rollup(conn, T0 + 33 * 60)
    expect(first.rows15m).toBe(2)
    const again = await rollup(conn, T0 + 33 * 60) // recomputes both buckets, changing nothing
    expect(again.rows15m).toBe(2)
    await conn.db.updateTable('samples_raw').set({ value: 99 }).where('ts', '=', T0).execute()
    const changed = await rollup(conn, T0 + 33 * 60) // one bucket's numbers change
    expect(changed.rows15m).toBe(2)
  })

  it('writes collector samples and events', async () => {
    expect(
      await writeSamples(conn, { kind: 'instance', id: 'sonarr' }, { 'queue.size': 3, bad: NaN }, T0 + 17, T0),
    ).toBe(1)
    await writeEvents(conn, { kind: 'instance', id: 'sonarr' }, [{ ts: T0, kind: 'down', data: { reason: 'timeout' } }])
    const raw = await conn.db.selectFrom('samples_raw').selectAll().execute()
    expect(raw.map((r) => Number(r.ts))).toEqual([T0])
    const ev = await queryEvents(conn, { kind: 'instance', id: 'sonarr' }, '24h', T0 + 60)
    expect(ev.events[0]).toMatchObject({ kind: 'down', data: { reason: 'timeout' } })
  })

  it('rolls up exactly across bucket edges, and again after late data and a restart', async () => {
    // 40 minutes from 12:00: two full 15-minute buckets and 10 minutes of a third.
    const values = Array.from({ length: 40 }, (_, i) => i) // value = minute index
    await seedRaw('cpu.percent', T0, values)

    // At 12:31 only the 12:00 bucket has settled (12:15 ends at 12:30, plus 2 minutes to settle).
    let r = await rollup(conn, T0 + 31 * 60)
    expect(r.through15m).toBe(T0 + 15 * 60)
    expect(await rollupRows('samples_15m', 'cpu.percent')).toEqual([{ ts: T0, avg: 7, min: 0, max: 14, count: 15 }])
    expect(await rollupRows('samples_1h', 'cpu.percent')).toEqual([])

    // 12:33: the 12:15 bucket too. A rerun at the same time changes nothing.
    r = await rollup(conn, T0 + 33 * 60)
    expect(r.through15m).toBe(T0 + 30 * 60)
    await rollup(conn, T0 + 33 * 60)
    expect(await rollupRows('samples_15m', 'cpu.percent')).toEqual([
      { ts: T0, avg: 7, min: 0, max: 14, count: 15 },
      { ts: T0 + 900, avg: 22, min: 15, max: 29, count: 15 },
    ])
    expect(await getState(conn, 'history.rollup.15m')).toBe(String(T0 + 1800))

    // Late data: the agent was buffering, and minutes 40-59 arrive after the rollup ran. A fresh connection stands in
    // for a restarted worker, picking up from the watermark.
    await seedRaw(
      'cpu.percent',
      T0 + 40 * 60,
      Array.from({ length: 20 }, (_, i) => 40 + i),
    )
    const c2 = URL === 'file::memory:' ? conn : connect(URL) // a second in-memory SQLite would be empty
    try {
      r = await rollup(c2, T0 + 62 * 60)
    } finally {
      if (c2 !== conn) await c2.destroy()
    }
    expect(r.through15m).toBe(T0 + 3600)
    expect(r.through1h).toBe(T0 + 3600)
    expect(await rollupRows('samples_15m', 'cpu.percent')).toEqual([
      { ts: T0, avg: 7, min: 0, max: 14, count: 15 },
      { ts: T0 + 900, avg: 22, min: 15, max: 29, count: 15 },
      { ts: T0 + 1800, avg: 37, min: 30, max: 44, count: 15 },
      { ts: T0 + 2700, avg: 52, min: 45, max: 59, count: 15 },
    ])
    expect(await rollupRows('samples_1h', 'cpu.percent')).toEqual([{ ts: T0, avg: 29.5, min: 0, max: 59, count: 60 }])
  })

  it('weights the hourly rollup by count', async () => {
    // 15 samples of 1 in the first quarter, 5 samples of 5 in the second: (15*1 + 5*5) / 20 = 2.
    await seedRaw('net.rx_bps', T0, Array(15).fill(1))
    await seedRaw('net.rx_bps', T0 + 900, Array(5).fill(5))
    await rollup(conn, T0 + 2 * 3600)
    expect(await rollupRows('samples_1h', 'net.rx_bps')).toEqual([{ ts: T0, avg: 2, min: 1, max: 5, count: 20 }])
  })

  it('prunes in chunks past each retention, and events after a year', async () => {
    // 120 series (more than one delete group) with 3 hours of raw samples each, starting 3 days ago.
    const now = T0
    const start = now - 3 * DAY
    for (let s = 0; s < 120; s++) await seedRaw(`k.s${s}`, start, Array(180).fill(s))
    const id = (await seriesIds.resolve(conn, host, ['k.s0'], now)).get('k.s0')!
    await conn.db
      .insertInto('samples_raw')
      .values([
        { series_id: id, ts: now - DAY, value: 1 },
        { series_id: id, ts: now - 60, value: 1 },
      ])
      .execute()
    await conn.db
      .insertInto('samples_15m')
      .values([
        { series_id: id, ts: now - 100 * DAY, avg: 1, min: 1, max: 1, count: 1 },
        { series_id: id, ts: now - 10 * DAY, avg: 1, min: 1, max: 1, count: 1 },
      ])
      .execute()
    await conn.db
      .insertInto('samples_1h')
      .values([
        { series_id: id, ts: now - 400 * DAY, avg: 1, min: 1, max: 1, count: 1 },
        { series_id: id, ts: now - 300 * DAY, avg: 1, min: 1, max: 1, count: 1 },
      ])
      .execute()
    await writeEvents(conn, host, [
      { ts: now - 400 * DAY, kind: 'old' },
      { ts: now - DAY, kind: 'new' },
    ])

    const r = await prune(conn, now, { raw: 2 * DAY, medium: 90 * DAY, long: 365 * DAY })
    expect(r).toEqual({ raw: 120 * 180, medium: 1, long: 1, events: 1 })
    const left = await conn.db.selectFrom('samples_raw').select('ts').execute()
    expect(left.map((x) => Number(x.ts)).sort()).toEqual([now - DAY, now - 60])
    expect(await getState(conn, 'history.prune.samples_raw')).toBe(String(now - 2 * DAY))
    // An hour later, from the watermark: nothing more to do.
    expect(await prune(conn, now + 3600, { raw: 2 * DAY, medium: 90 * DAY, long: 365 * DAY })).toEqual({
      raw: 0,
      medium: 0,
      long: 0,
      events: 0,
    })
  })

  it('reads series on the right grid for every range, filling unrolled buckets from finer tables', async () => {
    const now = T0 + 3600 + 30 // 13:00:30
    // Raw: 2 hours of minute samples, value = minutes since 11:00.
    const start = T0 - 3600
    await seedRaw(
      'cpu.percent',
      start,
      Array.from({ length: 121 }, (_, i) => i),
    )
    await seedRaw('disk./.used', start, Array(121).fill(4))
    await seedRaw('disk./data.used', start, Array(121).fill(8))

    // 1h: raw, 60 one-minute points ending at 13:00.
    const h = await querySeries(conn, host, ['cpu.percent', 'missing.key'], '1h', now)
    expect(h).toMatchObject({ range: '1h', step: 60, from: T0 + 60, to: T0 + 3600 })
    expect(h.series[0]!.unit).toBe('%')
    expect(h.series[0]!.points).toHaveLength(60)
    expect(h.series[0]!.points[0]).toEqual([T0 + 60, 61, 61, 61])
    expect(h.series[0]!.points.at(-1)).toEqual([T0 + 3600, 120, 120, 120])
    expect(h.series[1]).toEqual({ key: 'missing.key', unit: null, points: expect.any(Array) })
    expect(h.series[1]!.points.every((p) => p[1] === null)).toBe(true)

    // 24h: raw downsampled to 5 minutes. 12:00 bucket = minutes 60..64 -> avg 62.
    const d = await querySeries(conn, host, ['cpu.percent'], '24h', now)
    expect(d.step).toBe(300)
    expect(d.series[0]!.points).toHaveLength(288)
    const at = (pts: [number, ...unknown[]][], ts: number) => pts.find((p) => p[0] === ts)
    expect(at(d.series[0]!.points, T0)).toEqual([T0, 62, 60, 64])
    expect(at(d.series[0]!.points, T0 + 3600)).toEqual([T0 + 3600, 120, 120, 120]) // partial bucket: one sample

    // 7d before any rollup: everything from raw, in 15-minute buckets. 11:00 bucket = minutes 0..14 -> 7.
    let w = await querySeries(conn, host, ['cpu.percent'], '7d', now)
    expect(w.step).toBe(900)
    expect(w.series[0]!.points).toHaveLength(672)
    expect(at(w.series[0]!.points, T0 - 3600)).toEqual([T0 - 3600, 7, 0, 14])
    // After a rollup the same answer comes from samples_15m plus raw beyond the watermark.
    await rollup(conn, now)
    const w2 = await querySeries(conn, host, ['cpu.percent'], '7d', now)
    expect(w2.series).toEqual(w.series)
    // Prove the rollup table is read: change a rolled bucket and see it.
    await conn.db
      .updateTable('samples_15m')
      .set({ avg: 1000 })
      .where('ts', '=', T0 - 3600)
      .execute()
    w = await querySeries(conn, host, ['cpu.percent'], '7d', now)
    expect(at(w.series[0]!.points, T0 - 3600)![1]).toBe(1000)
    await conn.db
      .updateTable('samples_15m')
      .set({ avg: 7 })
      .where('ts', '=', T0 - 3600)
      .execute()

    // 30d: hourly. 11:00 = avg 29.5 (from 1h), 12:00 = 89.5 (15m + raw), 13:00 = 120 (raw only).
    const m = await querySeries(conn, host, ['cpu.percent'], '30d', now)
    expect(m.step).toBe(3600)
    expect(m.series[0]!.points).toHaveLength(720)
    expect(m.series[0]!.points.slice(-3)).toEqual([
      [T0 - 3600, 29.5, 0, 59],
      [T0, 89.5, 60, 119],
      [T0 + 3600, 120, 120, 120],
    ])

    // 1y: daily. All 121 samples are on 1 Dec: avg 60.
    const y = await querySeries(conn, host, ['cpu.percent'], '1y', now)
    expect(y.step).toBe(86_400)
    expect(y.series[0]!.points).toHaveLength(365)
    expect(y.series[0]!.points.at(-1)).toEqual([rangeWindow('1y', now).to, 60, 0, 120])

    // Globs.
    const g = await querySeries(conn, host, ['disk.*.used'], '1h', now)
    expect(g.series.map((s) => [s.key, s.points.at(-1)![1]])).toEqual([
      ['disk./.used', 4],
      ['disk./data.used', 8],
    ])
  })

  it('writes samples and events for several sources at once', async () => {
    const a = { kind: 'instance' as const, id: 'pg' }
    const b = { kind: 'instance' as const, id: 'sonarr' }
    const n = await writeSamplesMany(
      conn,
      [
        { source: a, ts: T0 + 5, metrics: { 'database_sizes.app': 1.5e9, 'database_sizes.auth': 3e6 } },
        { source: b, ts: T0, metrics: { queued: 2, bad: Infinity } },
        { source: a, ts: T0 + 60, metrics: { 'database_sizes.app': 1.6e9 } },
      ],
      T0,
    )
    expect(n).toBe(4)
    expect((await lateMarks(conn)).oldest).toBeNull() // recent samples leave no mark
    await writeSamplesMany(conn, [{ source: b, ts: T0 - 3 * 3600, metrics: { queued: 1 } }], T0)
    // Two writers marking different late buckets keep both marks; the oldest wins.
    await writeSamplesMany(conn, [{ source: a, ts: T0 - 2 * 3600, metrics: { 'database_sizes.app': 1 } }], T0)
    expect((await lateMarks(conn)).oldest).toBe(T0 - 3 * 3600)
    expect((await lateMarks(conn)).names).toHaveLength(2)
    const s = await querySeries(conn, a, ['database_sizes.*'], '1h', T0 + 60)
    expect(s.series.map((x) => [x.key, x.points.slice(-2).map((p) => p[1])])).toEqual([
      ['database_sizes.app', [1.5e9, 1.6e9]],
      ['database_sizes.auth', [3e6, null]],
    ])
    await writeEventsMany(conn, [
      { source: a, event: { ts: T0, kind: 'x', data: { n: 1 } } },
      { source: b, event: { ts: T0, kind: 'y' } },
    ])
    expect((await queryEvents(conn, b, '1h', T0 + 60)).events.map((e) => [e.kind, e.data])).toEqual([['y', null]])
  })

  it('guesses units from keys', () => {
    expect(unitForKey('cpu.percent')).toBe('%')
    expect(unitForKey('diskio.busy_percent')).toBe('%')
    expect(unitForKey('temp.cpu')).toBe('°C')
    expect(unitForKey('net.rx_bps')).toBe('B/s')
    expect(unitForKey('disk./var/lib/pgsql.free')).toBe('B')
    expect(unitForKey('container.plex.mem_bytes')).toBe('B')
    expect(unitForKey('uptime.seconds')).toBe('s')
    expect(unitForKey('cpu.load1')).toBeNull()
    expect(unitForKey('custom.raid.ok')).toBeNull()
  })

  it('reports rows, age and size per history table, and series by source', async () => {
    const empty = await historyStats(conn)
    expect(empty.tables.map((t) => [t.table, t.rows, t.oldest])).toEqual([
      ['samples_raw', 0, null],
      ['samples_15m', 0, null],
      ['samples_1h', 0, null],
      ['events', 0, null],
    ])
    await seedRaw('cpu.percent', T0, [1, 2, 3])
    await seedRaw('queued', T0 + 600, [4], { kind: 'instance', id: 'sonarr' })
    const s = await historyStats(conn)
    expect(s.tables[0]).toMatchObject({ table: 'samples_raw', rows: 4, oldest: T0, newest: T0 + 600 })
    expect(s.series).toEqual({ host: 1, instance: 1 })
    // Sizes come from the database's own catalogue; SQLite's in-memory build may not have dbstat.
    for (const t of s.tables) expect(t.bytes === null || t.bytes >= 0).toBe(true)
    expect(s.databaseBytes === null || s.databaseBytes > 0).toBe(true)
  })
})
