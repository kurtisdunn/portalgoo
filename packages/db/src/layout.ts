import type { Connection } from './connect'
import { nowSeconds, upsert } from './helpers'

/** Layout editor changes (SPEC.md, Layout: YAML and the editor). Values set in YAML win over these. */
export type LayoutOverride = { order?: number; span?: number; collapsed?: boolean }

export async function getLayoutOverrides(conn: Connection): Promise<Record<string, LayoutOverride>> {
  const rows = await conn.db.selectFrom('layout_overrides').select(['target', 'data']).execute()
  return Object.fromEntries(rows.map((r) => [r.target, JSON.parse(r.data) as LayoutOverride]))
}

export async function setLayoutOverride(conn: Connection, target: string, data: LayoutOverride): Promise<void> {
  await upsert(
    conn,
    'layout_overrides',
    { target, data: JSON.stringify(data), updated_at: nowSeconds() },
    ['target'],
    ['data', 'updated_at'],
  )
}

export async function clearLayoutOverrides(conn: Connection): Promise<void> {
  await conn.db.deleteFrom('layout_overrides').execute()
}
