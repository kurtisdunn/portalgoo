'use server'

import { AGENT_TOKEN_PATTERN } from '@portalgoo/core/agent-protocol'
import {
  createAgentToken,
  getAgentToken,
  getHostSnapshot,
  listAgentTokens,
  revokeAgentToken,
  type AgentTokenInfo,
} from '@portalgoo/db'
import { agentConfigSnippet, configuredHosts, installCommands, type InstallCommand } from '@/lib/server/hosts'
import { runtime } from '@/lib/server/runtime'
import { requireAdmin } from '@/lib/server/session'

/**
 * Server actions for Settings > Machines (SPEC.md "Tokens", "Install"). The frontend builds the page; every action
 * checks the admin role itself.
 */

export interface HostTokenRow {
  hostId: string
  name: string
  agent: boolean
  tokens: Omit<AgentTokenInfo, 'hostId'>[]
  /** When the newest batch arrived, or null if never. */
  lastBatchAt: number | null
  /** Keys dropped by the 400-key cap, and batches rejected for a wrong clock (latest occurrence). */
  warnings: { droppedKeys?: string[]; droppedAt?: number; rejectedBatches?: number; rejectedAt?: number } | null
}

/** Every host in hosts.yaml with its tokens (live and revoked) and ingest warnings. */
export async function listHostTokens(): Promise<HostTokenRow[]> {
  await requireAdmin()
  const rt = await runtime()
  const tokens = await listAgentTokens(rt.conn)
  const rows: HostTokenRow[] = []
  for (const h of configuredHosts(rt)) {
    const snap = await getHostSnapshot(rt.conn, h.id)
    rows.push({
      hostId: h.id,
      name: h.name,
      agent: h.agent,
      tokens: tokens
        .filter((t) => t.hostId === h.id)
        .map((t) => ({
          id: t.id,
          hint: t.hint,
          createdAt: t.createdAt,
          createdBy: t.createdBy,
          lastUsedAt: t.lastUsedAt,
          revokedAt: t.revokedAt,
        })),
      lastBatchAt: snap?.receivedAt ?? null,
      warnings: snap?.data.warnings ?? null,
    })
  }
  return rows
}

/**
 * Creates a token for an agent host. The plain token is in this answer only (it's stored hashed), together with
 * the agent config to paste, and the install commands for each platform. Pass `id` to `checkFirstBatch`.
 */
export async function createHostToken(
  hostId: string,
  opts: { caPath?: string } = {},
): Promise<
  | { ok: true; id: string; token: string; hint: string; config: string; install: InstallCommand[] }
  | { ok: false; error: string }
> {
  const viewer = await requireAdmin()
  const rt = await runtime()
  const host = configuredHosts(rt).find((h) => h.id === hostId)
  if (!host) return { ok: false, error: `No host "${hostId}" in hosts.yaml.` }
  if (!host.agent) return { ok: false, error: `${host.name} is set to agent: false; it's watched by ping.` }
  const t = await createAgentToken(rt.conn, host.id, viewer.email)
  rt.log.info({ host: host.id, token: t.hint, by: viewer.email }, 'Agent token created')
  return {
    ok: true,
    ...t,
    config: agentConfigSnippet(rt.env.publicUrl, t.token),
    install: installCommands(rt.env.publicUrl, t.token, caOption(opts.caPath)),
  }
}

const caOption = (caPath?: string) => (caPath?.trim() ? { ca: { path: caPath.trim() } } : {})

/**
 * What the Add a machine form starts from. `privateCaLikely` pre-ticks "Portalgoo uses a private CA" (Portalgoo on HTTPS
 * with NODE_EXTRA_CA_CERTS set); the admin decides, and gives the CA's path on the host.
 */
export async function addHostDefaults(): Promise<{ publicUrl: string; https: boolean; privateCaLikely: boolean }> {
  await requireAdmin()
  const rt = await runtime()
  const https = rt.env.publicUrl.startsWith('https:')
  return { publicUrl: rt.env.publicUrl, https, privateCaLikely: https && !!process.env.NODE_EXTRA_CA_CERTS }
}

/**
 * The install commands again for a token the admin already holds, when the CA choice changes after the token
 * was made (the token is never stored in plain text, so it comes from the form).
 */
export async function hostInstallCommands(token: string, caPath?: string): Promise<InstallCommand[]> {
  await requireAdmin()
  const rt = await runtime()
  if (!AGENT_TOKEN_PATTERN.test(token)) return []
  return installCommands(rt.env.publicUrl, token, caOption(caPath))
}

export async function revokeHostToken(tokenId: string): Promise<{ ok: boolean }> {
  const viewer = await requireAdmin()
  const rt = await runtime()
  const ok = await revokeAgentToken(rt.conn, tokenId)
  if (ok) rt.log.info({ tokenId, by: viewer.email }, 'Agent token revoked')
  return { ok }
}

/**
 * For the "waiting for the first batch" step: true once the agent has reached Portalgoo with this token (its first accepted request), so a
 * host still sending with an older token doesn't turn the new one green. Poll every few seconds.
 */
export async function checkFirstBatch(tokenId: string): Promise<{ received: boolean; at: number | null }> {
  await requireAdmin()
  const rt = await runtime()
  const t = await getAgentToken(rt.conn, tokenId)
  return { received: t?.lastUsedAt != null, at: t?.lastUsedAt ?? null }
}
