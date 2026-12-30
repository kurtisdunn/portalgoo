import type { AgentInfo, Inventory } from '@portalgoo/core/agent-protocol'
import type { Connection } from '../connect'
import { upsert } from '../helpers'

/** What `host_snapshots.data` holds: the latest of everything, for tiles, the fleet row and the machine view. */
export interface HostSnapshotData {
  agent?: AgentInfo
  inventory?: Inventory
  /** When the inventory last changed, epoch seconds. */
  inventoryAt?: number
  /** Numbers from the newest batch. `custom.*` keys are kept between batches until the agent restarts. */
  metrics: Record<string, number>
  /** States from the newest batch (container.plex.state: running). */
  states: Record<string, string>
  /** Latest ICMP result, for hosts with `agent: false`. */
  ping?: { ok: boolean; at: number; rttMs?: number; lastOkAt?: number }
  /** Problems to show in Settings > Machines. */
  warnings?: {
    /** Keys dropped by the 400-key cap in the newest batch that hit it. */
    droppedKeys?: string[]
    droppedAt?: number
    /** Batches thrown away for a timestamp outside the accepted window (wrong clock). */
    rejectedBatches?: number
    rejectedAt?: number
  }
}

export interface HostSnapshot {
  hostId: string
  /** Start of the minute of the newest batch. */
  ts: number
  /** When the newest request arrived. Liveness reads this. */
  receivedAt: number | null
  sleepingAt: number | null
  data: HostSnapshotData
}

const num = (v: number | null) => (v == null ? null : Number(v))

export async function getHostSnapshots(conn: Connection, hostIds?: string[]): Promise<Map<string, HostSnapshot>> {
  let q = conn.db.selectFrom('host_snapshots').selectAll()
  if (hostIds) {
    if (!hostIds.length) return new Map()
    q = q.where('host_id', 'in', hostIds)
  }
  const rows = await q.execute()
  return new Map(
    rows.map((r) => [
      r.host_id,
      {
        hostId: r.host_id,
        ts: Number(r.ts),
        receivedAt: num(r.received_at),
        sleepingAt: num(r.sleeping_at),
        data: parseData(r.data),
      },
    ]),
  )
}

export async function getHostSnapshot(conn: Connection, hostId: string): Promise<HostSnapshot | null> {
  return (await getHostSnapshots(conn, [hostId])).get(hostId) ?? null
}

export async function putHostSnapshot(conn: Pick<Connection, 'db' | 'dialect'>, s: HostSnapshot): Promise<void> {
  await upsert(
    conn,
    'host_snapshots',
    { host_id: s.hostId, ts: s.ts, received_at: s.receivedAt, sleeping_at: s.sleepingAt, data: JSON.stringify(s.data) },
    ['host_id'],
    ['ts', 'received_at', 'sleeping_at', 'data'],
  )
}

function parseData(text: string): HostSnapshotData {
  try {
    const d = JSON.parse(text) as Partial<HostSnapshotData>
    return { ...d, metrics: d.metrics ?? {}, states: d.states ?? {} }
  } catch {
    return { metrics: {}, states: {} }
  }
}
