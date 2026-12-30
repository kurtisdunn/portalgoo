import { secrets as crypto } from '@portalgoo/core'
import type { Connection } from './connect'
import { nowSeconds, upsert } from './helpers'

export interface SecretInfo {
  name: string
  source: 'environment' | 'database'
  updatedAt: number | null // epoch seconds, database only
}

const NAME = /^[a-z0-9_]+$/

/**
 * Secrets: environment first (PORTALGOO_SECRET_<NAME>), then the encrypted table. Values are only decrypted here,
 * server-side, and never logged.
 */
export class SecretStore {
  constructor(
    private readonly conn: Connection,
    private readonly key: Buffer,
    private readonly env: Record<string, string | undefined> = process.env,
  ) {}

  async get(name: string): Promise<string | null> {
    // "key" would read PORTALGOO_SECRET_KEY, the master key itself: never from the environment, and refused as a name.
    const fromEnv = name === 'key' ? undefined : this.env[crypto.envNameFor(name)]
    if (fromEnv !== undefined) return fromEnv
    const row = await this.conn.db
      .selectFrom('secrets')
      .select(['ciphertext', 'nonce'])
      .where('name', '=', name)
      .executeTakeFirst()
    return row ? crypto.open(name, row, this.key) : null
  }

  async set(name: string, value: string): Promise<void> {
    if (!NAME.test(name)) throw new Error('Secret names use lower-case letters, digits and _.')
    const sealed = crypto.seal(name, value, this.key)
    const now = nowSeconds()
    // created_at is only set on insert; on update it's left alone
    const existing = await this.conn.db
      .selectFrom('secrets')
      .select('created_at')
      .where('name', '=', name)
      .executeTakeFirst()
    await upsert(
      this.conn,
      'secrets',
      { name, ...sealed, created_at: existing?.created_at ?? now, updated_at: now },
      ['name'],
      ['ciphertext', 'nonce', 'updated_at'],
    )
  }

  async delete(name: string): Promise<boolean> {
    const r = await this.conn.db.deleteFrom('secrets').where('name', '=', name).executeTakeFirst()
    return Number(r.numDeletedRows) > 0
  }

  async list(): Promise<SecretInfo[]> {
    const rows = await this.conn.db.selectFrom('secrets').select(['name', 'updated_at']).orderBy('name').execute()
    const out = new Map<string, SecretInfo>(
      rows.map((r) => [r.name, { name: r.name, source: 'database' as const, updatedAt: Number(r.updated_at) }]),
    )
    for (const k of Object.keys(this.env)) {
      if (k.startsWith('PORTALGOO_SECRET_') && k !== 'PORTALGOO_SECRET_KEY') {
        const name = k.slice('PORTALGOO_SECRET_'.length).toLowerCase()
        out.set(name, { name, source: 'environment', updatedAt: null })
      }
    }
    return [...out.values()].sort((a, b) => a.name.localeCompare(b.name))
  }
}

/** Re-encrypts every stored secret with a new key, in one transaction. Returns how many were changed. */
export async function rotateSecretKey(conn: Connection, oldKey: Buffer, newKey: Buffer): Promise<number> {
  return conn.db.transaction().execute(async (trx) => {
    const rows = await trx.selectFrom('secrets').selectAll().execute()
    for (const row of rows) {
      const plain = crypto.open(row.name, row, oldKey) // throws on a wrong old key, rolling everything back
      const sealed = crypto.seal(row.name, plain, newKey)
      await trx
        .updateTable('secrets')
        .set({ ...sealed, updated_at: nowSeconds() })
        .where('name', '=', row.name)
        .execute()
    }
    return rows.length
  })
}
