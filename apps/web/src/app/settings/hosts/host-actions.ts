'use server'

import { ConfigWriteError, updateConfigFile } from '@portalgoo/core/config'
import { revalidatePath } from 'next/cache'
import { isSeq } from 'yaml'
import { runtime } from '@/lib/server/runtime'
import { requireAdmin } from '@/lib/server/session'

/** Adding a host to hosts.yaml (SPEC.md Settings UI, Hosts). Tokens are the data agent's actions in actions.ts. */
export interface NewHost {
  id: string
  name: string
  role?: string
  icon?: string
  agent: boolean
  /** For hosts without an agent: the address to ping. */
  ping?: string
  /** "01:00-07:00" windows when it's off on purpose. */
  asleep?: string[]
  sleepsOnIdle?: boolean
}

export type HostResult = { ok: true; id: string; message: string } | { ok: false; error: string; field?: string }

const ID = /^[a-z0-9][a-z0-9-]*$/
const WINDOW = /^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-4]):[0-5]\d$/

export async function addHost(input: NewHost, expectedHash: string | null): Promise<HostResult> {
  await requireAdmin()
  const rt = await runtime()
  if (!rt.config.current.writable)
    return { ok: false, error: `The config folder (${rt.env.configDir}) is read-only. Add the host to hosts.yaml where it comes from.` }
  const id = String(input.id ?? '').trim()
  const name = String(input.name ?? '').trim()
  if (!name) return { ok: false, error: 'Give the machine a name.', field: 'name' }
  if (!ID.test(id)) return { ok: false, error: 'Use lower-case letters, digits and dashes for the id, like media-server.', field: 'id' }
  if (rt.config.current.config?.hosts.some((h) => h.id === id))
    return { ok: false, error: `There's already a host with the id "${id}".`, field: 'id' }
  const asleep = (input.asleep ?? []).map((w) => w.trim()).filter(Boolean)
  const bad = asleep.find((w) => !WINDOW.test(w))
  if (bad) return { ok: false, error: `"${bad}" isn't a time window. Use HH:MM-HH:MM, like 01:00-07:00.`, field: 'asleep' }
  if (!input.agent && !input.ping?.trim())
    return { ok: false, error: 'A machine without the agent needs an address to ping.', field: 'ping' }
  const host: Record<string, unknown> = { id, name }
  if (input.role?.trim()) host.role = input.role.trim()
  if (input.icon?.trim()) host.icon = input.icon.trim()
  host.agent = !!input.agent
  if (!input.agent) host.ping = input.ping!.trim()
  if (asleep.length || input.sleepsOnIdle)
    host.schedule = { ...(asleep.length ? { asleep } : {}), ...(input.sleepsOnIdle ? { sleepsOnIdle: true } : {}) }
  try {
    await updateConfigFile(
      rt.env.configDir,
      'hosts',
      (doc) => {
        let seq = doc.get('hosts', true)
        if (!isSeq(seq)) {
          doc.set('hosts', doc.createNode([]))
          seq = doc.get('hosts', true)
        }
        if (!isSeq(seq)) throw new Error('hosts.yaml has no hosts list')
        seq.add(doc.createNode(host))
      },
      { expectedHash },
    )
    await rt.config.reload()
    revalidatePath('/', 'layout')
    return { ok: true, id, message: `Added ${name}.` }
  } catch (e) {
    return { ok: false, error: e instanceof ConfigWriteError ? e.message : `Couldn't save: ${(e as Error).message}` }
  }
}
