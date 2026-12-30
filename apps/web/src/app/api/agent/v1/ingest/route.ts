import { parseIngest } from '@portalgoo/core/agent-protocol'
import { rateLimited } from '@portalgoo/core/log'
import { findAgentToken, ingestAgentRequest, nowSeconds, touchAgentToken } from '@portalgoo/db'
import { takeActions } from '@/lib/server/agent-actions'
import { bearerToken, readAgentBody } from '@/lib/server/agent-body'
import { configuredHosts, jsonError, rawRetentionSeconds } from '@/lib/server/hosts'
import { runtime } from '@/lib/server/runtime'

/**
 * `POST /api/agent/v1/ingest` (SPEC.md "Protocol"). Token hash lookup scoped to one host, gzip, 1 MB, schema check,
 * then one multi-row insert, one snapshot write and events for real changes. No per-request logs: only first
 * contact, and rate-limited warnings for bad tokens and dropped keys.
 */
const g = globalThis as unknown as { __portalgooIngestWarn?: ReturnType<typeof rateLimited> }

/** Seconds until the agent should send again. */
const NEXT = 60

export async function POST(req: Request) {
  const rt = await runtime()
  const warn = (g.__portalgooIngestWarn ??= rateLimited(rt.log))
  const token = bearerToken(req.headers.get('authorization'))
  const found = token ? await findAgentToken(rt.conn, token) : null
  if (!found) {
    warn('ingest:token', 'An agent sent a missing, unknown or revoked token', {
      from: req.headers.get('x-forwarded-for') ?? undefined,
    })
    return jsonError(401, 'The token is wrong or revoked.', { 'WWW-Authenticate': 'Bearer' })
  }
  const host = configuredHosts(rt).find((h) => h.id === found.hostId)
  if (!host || !host.agent) {
    warn(`ingest:host:${found.hostId}`, 'An agent token belongs to a host that is not an agent host in hosts.yaml', {
      host: found.hostId,
    })
    return jsonError(401, `Host "${found.hostId}" isn't an agent host in hosts.yaml.`)
  }

  const body = await readAgentBody(req)
  if (!body.ok) return jsonError(body.status, body.error)
  const parsed = parseIngest(body.value)
  if (!parsed.ok) {
    warn(`ingest:invalid:${host.id}`, 'An agent sent a request that does not match the protocol', {
      host: host.id,
      problems: parsed.problems.slice(0, 5),
    })
    return Response.json({ error: parsed.problems.join('; ') }, { status: 422 })
  }

  const now = nowSeconds()
  const result = await ingestAgentRequest(rt.conn, host.id, parsed.value, {
    now,
    rawRetentionSeconds: rawRetentionSeconds(rt),
  })
  await touchAgentToken(rt.conn, found.id, found.lastUsedAt, now)
  if (result.first) rt.log.info({ host: host.id }, `First data from ${host.name}`)
  if (result.dropped.length)
    warn(`ingest:cap:${host.id}`, `${host.name} sent more than 400 metrics; extra keys were dropped`, {
      host: host.id,
      dropped: result.dropped.length,
    })
  if (result.rejectedBatches)
    warn(
      `ingest:clock:${host.id}`,
      `${host.name} sent batches with timestamps outside the accepted window; check its clock`,
      {
        host: host.id,
        batches: result.rejectedBatches,
      },
    )
  // Restarts asked for in the browser go out only to an agent that says it takes them.
  const actions = parsed.value.agent.actions?.includes('restart') ? takeActions(host.id) : []
  return Response.json({ next: NEXT, ...(actions.length ? { actions } : {}) })
}
