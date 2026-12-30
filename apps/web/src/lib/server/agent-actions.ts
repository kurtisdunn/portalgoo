import 'server-only'
import { randomUUID } from 'node:crypto'
import type { AgentAction } from '@portalgoo/core/agent-protocol'

/**
 * Actions waiting for an agent (SPEC.md "Actions"). The agent only talks to Portalgoo when it sends, so a restart asked
 * for in the browser waits here until that host's next ingest request (within a minute) and goes back in the answer.
 * In memory on purpose: an action nobody collected in 10 minutes, or one asked for before a restart of Portalgoo, is
 * dropped rather than carried out late.
 */
const MAX_AGE_MS = 10 * 60_000

interface Pending extends AgentAction {
  at: number
}

const g = globalThis as unknown as { __portalgooAgentActions?: Map<string, Pending[]> }
const queue = (): Map<string, Pending[]> => (g.__portalgooAgentActions ??= new Map())

export function enqueueAction(hostId: string, action: Omit<AgentAction, 'id'>, now = Date.now()): string {
  const id = randomUUID()
  const list = (queue().get(hostId) ?? []).filter((a) => now - a.at < MAX_AGE_MS)
  // Asking twice for the same thing before the agent collects it is one action.
  if (!list.some((a) => a.kind === action.kind && a.container === action.container)) list.push({ ...action, id, at: now })
  queue().set(hostId, list.slice(-10))
  return id
}

/** The host's waiting actions, removed from the queue: the ingest route hands them to the agent. */
export function takeActions(hostId: string, now = Date.now()): AgentAction[] {
  const list = queue().get(hostId)
  if (!list?.length) return []
  queue().delete(hostId)
  return list.filter((a) => now - a.at < MAX_AGE_MS).map(({ id, kind, container }) => ({ id, kind, container }))
}
