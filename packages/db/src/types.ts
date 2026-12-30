import type { Generated } from 'kysely'

/** Portalgoo's own tables. Better Auth's tables (user, session, account, verification) are managed by Better Auth. */
export interface DB {
  secrets: {
    name: string
    ciphertext: string
    nonce: string
    created_at: number // epoch seconds
    updated_at: number
  }
  layout_overrides: {
    target: string // "group:<name>" or "tile:<group>/<key>"
    data: string // JSON
    updated_at: number
  }
  jobs_lease: {
    name: string
    holder: string
    expires_at: number
  }
  jobs_state: {
    name: string
    value: string
    updated_at: number
  }
  series: {
    id: Generated<number>
    source_kind: SourceKind
    source_id: string
    key: string
    unit: string | null
    created_at: number
    last_seen: number
  }
  samples_raw: {
    series_id: number
    ts: number
    value: number
  }
  samples_15m: Rollup
  samples_1h: Rollup
  events: {
    id: Generated<number>
    source_kind: SourceKind
    source_id: string
    ts: number
    kind: string
    data: string | null // JSON
  }
  host_snapshots: {
    host_id: string
    ts: number // start of the minute of the newest batch
    received_at: number | null // when the newest request arrived (liveness)
    sleeping_at: number | null // newest "sleeping" event from the agent
    data: string // JSON, see HostSnapshotData
  }
  agent_tokens: {
    id: string
    host_id: string
    token_hash: string // SHA-256 hex of the whole token
    hint: string // "hgr_ag_abcd…", for the settings list
    created_at: number
    created_by: string | null
    last_used_at: number | null
    revoked_at: number | null
  }
}

export type SourceKind = 'host' | 'instance' | 'alert'

export interface Rollup {
  series_id: number
  ts: number // start of the bucket
  avg: number
  min: number
  max: number
  count: number
}
