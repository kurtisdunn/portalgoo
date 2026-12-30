import { AGENT_TOKEN_PATTERN, AGENT_TOKEN_PREFIX } from '@portalgoo/core/agent-protocol'
import { createHash, randomBytes } from 'node:crypto'
import type { Connection } from '../connect'
import { nowSeconds } from '../helpers'

/**
 * Agent tokens (SPEC.md "Tokens"): one or more per host, stored as a SHA-256 hash, shown once, revocable.
 * A token only ever ingests for its own host.
 */
export interface AgentTokenInfo {
  id: string
  hostId: string
  hint: string
  createdAt: number
  createdBy: string | null
  lastUsedAt: number | null
  revokedAt: number | null
}

export const hashAgentToken = (token: string) => createHash('sha256').update(token, 'utf8').digest('hex')

/** Creates a token for a host. The plain token is returned once and never stored. */
export async function createAgentToken(
  conn: Connection,
  hostId: string,
  createdBy: string | null = null,
): Promise<{ id: string; token: string; hint: string }> {
  const token = AGENT_TOKEN_PREFIX + randomBytes(32).toString('base64url')
  const id = randomBytes(12).toString('hex')
  const hint = `${token.slice(0, AGENT_TOKEN_PREFIX.length + 4)}…`
  await conn.db
    .insertInto('agent_tokens')
    .values({
      id,
      host_id: hostId,
      token_hash: hashAgentToken(token),
      hint,
      created_at: nowSeconds(),
      created_by: createdBy,
      last_used_at: null,
      revoked_at: null,
    })
    .execute()
  return { id, token, hint }
}

/** The live token matching a presented bearer value, or null. Malformed values cost no query. */
export async function findAgentToken(
  conn: Connection,
  token: string,
): Promise<{ id: string; hostId: string; lastUsedAt: number | null } | null> {
  if (!AGENT_TOKEN_PATTERN.test(token)) return null
  const row = await conn.db
    .selectFrom('agent_tokens')
    .select(['id', 'host_id', 'last_used_at'])
    .where('token_hash', '=', hashAgentToken(token))
    .where('revoked_at', 'is', null)
    .executeTakeFirst()
  return row
    ? { id: row.id, hostId: row.host_id, lastUsedAt: row.last_used_at == null ? null : Number(row.last_used_at) }
    : null
}

/** Records use at most once an hour, so a token costs no write per batch. */
export async function touchAgentToken(conn: Connection, id: string, lastUsedAt: number | null, now = nowSeconds()) {
  if (lastUsedAt != null && now - lastUsedAt < 3600) return
  await conn.db.updateTable('agent_tokens').set({ last_used_at: now }).where('id', '=', id).execute()
}

export async function revokeAgentToken(conn: Connection, id: string): Promise<boolean> {
  const r = await conn.db
    .updateTable('agent_tokens')
    .set({ revoked_at: nowSeconds() })
    .where('id', '=', id)
    .where('revoked_at', 'is', null)
    .executeTakeFirst()
  return Number(r.numUpdatedRows) > 0
}

export async function listAgentTokens(conn: Connection, hostId?: string): Promise<AgentTokenInfo[]> {
  let q = conn.db.selectFrom('agent_tokens').selectAll().orderBy('created_at', 'desc')
  if (hostId) q = q.where('host_id', '=', hostId)
  const rows = await q.execute()
  const n = (v: number | null) => (v == null ? null : Number(v))
  return rows.map((r) => ({
    id: r.id,
    hostId: r.host_id,
    hint: r.hint,
    createdAt: Number(r.created_at),
    createdBy: r.created_by,
    lastUsedAt: n(r.last_used_at),
    revokedAt: n(r.revoked_at),
  }))
}

export async function getAgentToken(conn: Connection, id: string): Promise<AgentTokenInfo | null> {
  return (await listAgentTokens(conn)).find((t) => t.id === id) ?? null
}
