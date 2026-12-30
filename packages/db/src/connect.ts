import Database from 'better-sqlite3'
import { Kysely, MysqlDialect, PostgresDialect, SqliteDialect, type Dialect } from 'kysely'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { createPool } from 'mysql2'
import pg from 'pg'
import type { DB } from './types'

export type DialectName = 'sqlite' | 'postgres' | 'mysql'

export interface Connection {
  db: Kysely<DB>
  dialect: DialectName
  /** A short description for logs and the About page, without credentials. */
  describe: string
  destroy: () => Promise<void>
}

// Postgres returns bigint (int8) and numeric as strings by default. Portalgoo's bigints are epoch seconds and
// counters that fit in a double, so read them as numbers.
pg.types.setTypeParser(20, (v) => Number(v))

export const DEFAULT_DATABASE_URL = 'file:./data/portalgoo.db'

export function dialectOf(url: string): DialectName {
  if (/^postgres(ql)?:\/\//.test(url)) return 'postgres'
  if (/^mysql:\/\//.test(url)) return 'mysql'
  if (/^(file:|sqlite:)/.test(url)) return 'sqlite'
  throw new Error(`DATABASE_URL must start with postgres://, mysql:// or file: (got "${url.split(':')[0]}:").`)
}

export interface ConnectOptions {
  /**
   * Called when a pooled connection fails while nobody is using it: the database restarted, or an admin ended the
   * session. The pool drops that connection and opens a new one on the next query. Without a handler such an error
   * would crash the process. The default writes one line to stderr.
   */
  onPoolError?: (err: Error) => void
}

const defaultPoolError = (err: Error) =>
  console.error(`portalgoo: a database connection was closed (${err.message}); the next query opens a new one`)

export function connect(
  url: string = process.env.DATABASE_URL || DEFAULT_DATABASE_URL,
  { onPoolError = defaultPoolError }: ConnectOptions = {},
): Connection {
  const dialectName = dialectOf(url)
  let dialect: Dialect
  let describe: string
  if (dialectName === 'sqlite') {
    const path = url.replace(/^(file|sqlite):(\/\/)?/, '')
    const file = path === ':memory:' ? path : resolve(path)
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
    const sqlite = new Database(file)
    sqlite.pragma('journal_mode = WAL')
    sqlite.pragma('synchronous = NORMAL')
    sqlite.pragma('busy_timeout = 5000')
    sqlite.pragma('foreign_keys = ON')
    dialect = new SqliteDialect({ database: sqlite })
    describe = `SQLite at ${file}`
  } else if (dialectName === 'postgres') {
    // A host that's off drops packets rather than refusing; give up on a connection after 10 s (mysql2's default)
    // instead of the system's TCP timeout of minutes.
    const pool = new pg.Pool({ connectionString: url, max: 10, connectionTimeoutMillis: 10_000 })
    pool.on('error', onPoolError)
    dialect = new PostgresDialect({ pool })
    const u = new URL(url)
    describe = `Postgres at ${u.hostname}${u.port ? ':' + u.port : ''}${u.pathname}`
  } else {
    // dateStrings keeps DATETIME values as text; Portalgoo stores its own times as epoch seconds anyway.
    const u = new URL(url)
    const q = u.searchParams
    const pool = createPool({
      host: u.hostname,
      port: Number(u.port || 3306),
      user: decodeURIComponent(u.username),
      password: decodeURIComponent(u.password),
      database: decodeURIComponent(u.pathname.slice(1)),
      connectionLimit: 10,
      supportBigNumbers: true,
      bigNumberStrings: false,
      // MySQL 8's default login (caching_sha2_password) needs TLS or the server's key on first login.
      // ?ssl=true uses TLS (recommended); ?allowPublicKeyRetrieval=true is fine on a trusted LAN.
      ssl: q.get('ssl') === 'true' ? {} : undefined,
      allowPublicKeyRetrieval: q.get('allowPublicKeyRetrieval') === 'true',
    } as Parameters<typeof createPool>[0])
    // mysql2 removes a failed idle connection from the pool itself, but only listens once; a second error on the
    // same connection would still be unhandled.
    pool.on('connection', (c) => c.on('error', onPoolError))
    dialect = new MysqlDialect({ pool })
    describe = `MySQL at ${u.hostname}${u.port ? ':' + u.port : ''}${u.pathname}`
  }
  const db = new Kysely<DB>({ dialect })
  return { db, dialect: dialectName, describe, destroy: () => db.destroy() }
}
