'use server'

import { createSocket } from 'node:dgram'
import { getHostSnapshot, nowSeconds, writeEvents } from '@portalgoo/db'
import { enqueueAction } from '@/lib/server/agent-actions'
import { runtime } from '@/lib/server/runtime'
import { requireAdmin } from '@/lib/server/session'
import { magicPacket, wakeMac } from '@/lib/wol'

export type ActionResult = { ok: true; message: string } | { ok: false; error: string }

/** Wake: a Wake-on-LAN magic packet from the Portalgoo server to the host's MAC (SPEC.md "Actions"). */
export async function wakeHost(hostId: string): Promise<ActionResult> {
  const viewer = await requireAdmin()
  const rt = await runtime()
  const host = rt.config.current.config?.hosts.find((h) => h.id === hostId)
  if (!host?.wol) return { ok: false, error: 'This host has no wol: in hosts.yaml.' }
  const snap = await getHostSnapshot(rt.conn, hostId)
  const mac = wakeMac(host.wol.mac, snap?.data.inventory?.interfaces)
  if (!mac) return { ok: false, error: `No MAC address for ${host.name}. Add wol.mac in hosts.yaml.` }
  try {
    const packet = magicPacket(mac)
    await new Promise<void>((resolve, reject) => {
      const sock = createSocket('udp4')
      sock.once('error', reject)
      sock.bind(() => {
        sock.setBroadcast(true)
        sock.send(packet, host.wol!.port, host.wol!.broadcast, (err) => {
          sock.close()
          if (err) reject(err)
          else resolve()
        })
      })
    })
  } catch (e) {
    return { ok: false, error: `Couldn't send the wake packet: ${(e as Error).message}` }
  }
  await writeEvents(rt.conn, { kind: 'host', id: hostId }, [
    { ts: nowSeconds(), kind: 'action', data: { kind: 'wake', target: mac, by: viewer?.name ?? 'admin', ok: true } },
  ])
  rt.log.info({ host: hostId, by: viewer?.email }, `Wake-on-LAN sent to ${host.name}`)
  return { ok: true, message: `Sent the wake packet to ${host.name}. It usually takes a minute to come up.` }
}

/** Restart: queued for the host's agent, which collects it with its next send (SPEC.md "Actions"). */
export async function restartContainer(hostId: string, container: string): Promise<ActionResult> {
  const viewer = await requireAdmin()
  const rt = await runtime()
  const host = rt.config.current.config?.hosts.find((h) => h.id === hostId)
  if (!host) return { ok: false, error: `No host "${hostId}" in hosts.yaml.` }
  if (typeof container !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(container))
    return { ok: false, error: "That isn't a container name." }
  const snap = await getHostSnapshot(rt.conn, hostId)
  if (!snap?.data.agent?.actions?.includes('restart'))
    return { ok: false, error: `${host.name}'s agent doesn't take restarts. Set actions: true in its config and restart it.` }
  if (snap.data.states[`container.${container}.state`] === undefined)
    return { ok: false, error: `${host.name} doesn't report a container "${container}".` }
  enqueueAction(hostId, { kind: 'restart', container })
  await writeEvents(rt.conn, { kind: 'host', id: hostId }, [
    { ts: nowSeconds(), kind: 'action', data: { kind: 'restart', target: container, by: viewer?.name ?? 'admin', requested: true } },
  ])
  rt.log.info({ host: hostId, container, by: viewer?.email }, `Restart of ${container} on ${host.name} requested`)
  return { ok: true, message: `Asked ${host.name} to restart ${container}. Its agent picks it up within a minute.` }
}
