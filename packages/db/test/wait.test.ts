import type { KyselyPlugin } from 'kysely'
import { afterAll, describe, expect, it } from 'vitest'
import { connect, isUnreachable, waitForDatabase, type Connection } from '../src'

const err = (code: string, message = code) => Object.assign(new Error(message), { code })

describe('isUnreachable', () => {
  it.each([
    ['refused', err('ECONNREFUSED')],
    ['reset', err('ECONNRESET')],
    ['DNS', err('EAI_AGAIN')],
    ['Postgres starting up', err('57P03', 'the database system is starting up')],
    ['Postgres admin shutdown', err('57P01', 'terminating connection due to administrator command')],
    ['Postgres connection exception', err('08006')],
    ['MySQL connection lost', err('PROTOCOL_CONNECTION_LOST')],
    ['pg, server gone', new Error('Connection terminated unexpectedly')],
    ['pg, connect timeout', new Error('timeout exceeded when trying to connect')],
    ['pg, timeout while connecting', new Error('Connection terminated due to connection timeout')],
    ['wrapped', new Error('Database migration failed', { cause: err('ECONNREFUSED') })],
    ['every address refused', Object.assign(new AggregateError([err('ECONNREFUSED'), err('ECONNREFUSED')]), {})],
  ])('yes: %s', (_, e) => expect(isUnreachable(e)).toBe(true))

  it.each([
    ['wrong password (Postgres)', err('28P01', 'password authentication failed')],
    ['wrong password (MySQL)', err('ER_ACCESS_DENIED_ERROR')],
    ['missing table', err('42P01')],
    ['a plain error', new Error('Database migration 0003 failed: syntax error')],
    ['not an error', 'nope'],
    ['nothing', undefined],
  ])('no: %s', (_, e) => expect(isUnreachable(e)).toBe(false))
})

describe('waitForDatabase', () => {
  const base = connect('file::memory:')
  afterAll(() => base.destroy())

  /** A connection whose queries throw each of `errors` in turn, then work. */
  function failing(...errors: unknown[]): { conn: Connection; tries: () => number } {
    let n = 0
    const plugin: KyselyPlugin = {
      transformQuery(args) {
        if (n < errors.length) throw errors[n++]
        n++
        return args.node
      },
      transformResult: async (args) => args.result,
    }
    return { conn: { ...base, db: base.db.withPlugin(plugin) }, tries: () => n }
  }

  function recorder() {
    const lines: string[] = []
    return {
      lines,
      log: { warn: (_: object, m: string) => lines.push(`warn: ${m}`), info: (m: string) => lines.push(`info: ${m}`) },
    }
  }

  it('returns at once when the database answers', async () => {
    const { lines, log } = recorder()
    await waitForDatabase(base, { log })
    expect(lines).toEqual([])
  })

  it('waits through a restart, logging the first failure and the recovery only', async () => {
    const { conn, tries } = failing(err('ECONNREFUSED'), err('57P03'), err('ECONNREFUSED'))
    const { lines, log } = recorder()
    await waitForDatabase(conn, { log, firstDelayMs: 1, maxDelayMs: 2 })
    expect(tries()).toBe(4)
    expect(lines).toHaveLength(2)
    expect(lines[0]).toBe('warn: Waiting for the database to answer')
    expect(lines[1]).toMatch(/^info: The database answers again after \d+ s$/)
  })

  it('reminds while it keeps waiting', async () => {
    const { conn } = failing(err('ECONNREFUSED'), err('ECONNREFUSED'), err('ECONNREFUSED'))
    const { lines, log } = recorder()
    await waitForDatabase(conn, { log, firstDelayMs: 2, maxDelayMs: 2, remindEveryMs: 0 })
    expect(lines.filter((l) => l === 'warn: Still waiting for the database')).toHaveLength(2)
  })

  it("throws at once on an error waiting won't fix", async () => {
    const { conn, tries } = failing(err('28P01', 'password authentication failed'))
    await expect(waitForDatabase(conn, { firstDelayMs: 1 })).rejects.toThrow('password authentication failed')
    expect(tries()).toBe(1)
  })

  it('stops when aborted', async () => {
    const { conn } = failing(...Array.from({ length: 1000 }, () => err('ECONNREFUSED')))
    const ac = new AbortController()
    setTimeout(() => ac.abort(new Error('stopping')), 20)
    await expect(waitForDatabase(conn, { firstDelayMs: 5, maxDelayMs: 5, signal: ac.signal })).rejects.toThrow(
      'stopping',
    )
  })

  it('treats a real refused connection as worth waiting for', async () => {
    // Nothing listens on port 1.
    const conn = connect('postgres://u:p@127.0.0.1:1/x', { onPoolError: () => {} })
    const ac = new AbortController()
    const { lines, log } = recorder()
    setTimeout(() => ac.abort(new Error('stopping')), 300)
    try {
      await expect(waitForDatabase(conn, { log, firstDelayMs: 50, signal: ac.signal })).rejects.toThrow('stopping')
      expect(lines[0]).toBe('warn: Waiting for the database to answer')
    } finally {
      await conn.destroy()
    }
  })
})
