'use server'

import { ConfigWriteError, updateConfigFile } from '@portalgoo/core/config'
import { getLayoutOverrides, setLayoutOverride } from '@portalgoo/db'
import { revalidatePath } from 'next/cache'
import type { Document } from 'yaml'
import { MAX_FIELDS, shiftAfterRemoval } from '@/lib/dashboard-layout'
import {
  addGroup,
  addTile,
  removeGroup,
  removeTile,
  updateGroup,
  updateTile,
  type GroupInput,
  type TileInput,
} from '@/lib/dashboard-yaml'
import { runtime } from '@/lib/server/runtime'
import { writeThen } from '@/lib/write-then'
import { requireAdmin } from '@/lib/server/session'

export type DashboardResult = { ok: true; message: string; hash: string } | { ok: false; error: string }

async function change(
  expectedHash: string | null,
  mutate: (doc: Document) => void,
  message: string,
  after?: () => Promise<void>,
): Promise<DashboardResult> {
  await requireAdmin()
  const rt = await runtime()
  if (!rt.config.current.writable)
    return { ok: false, error: `The config folder (${rt.env.configDir}) is read-only. Change dashboard.yaml where it comes from.` }
  const r = await writeThen(
    () => updateConfigFile(rt.env.configDir, 'dashboard', mutate, { expectedHash }),
    after,
    (e) => rt.log.error({ err: e }, 'Updating layout overrides after a dashboard.yaml change failed'),
  )
  if (!r.ok)
    return {
      ok: false,
      error: r.error instanceof ConfigWriteError ? r.error.message : `Couldn't save: ${(r.error as Error).message}`,
    }
  const hash = r.value.hash
  // The file has changed, so this is a success; a failed follow-up is reported in the message.
  const note = r.afterFailed
    ? " The saved layout couldn't be updated to match; if tiles look out of place, use Reset in the layout editor."
    : ''
  await rt.config.reload().catch((e) => rt.log.error({ err: e }, 'Config reload after a write failed'))
  revalidatePath('/', 'layout')
  return { ok: true, message: message + note, hash }
}

function cleanGroup(input: GroupInput): GroupInput | string {
  const name = String(input?.name ?? '').trim()
  if (!name) return 'Give the group a name.'
  if (name.length > 80) return 'Use a shorter name (80 characters at most).'
  return { name, icon: String(input.icon ?? '').trim() || undefined }
}

async function cleanTile(input: TileInput): Promise<TileInput | string> {
  const rt = await runtime()
  const config = rt.config.current.config
  const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
  const t: TileInput = {
    integration: s(input.integration),
    name: s(input.name),
    href: s(input.href),
    icon: s(input.icon),
    description: s(input.description),
    fields: Array.isArray(input.fields)
      ? input.fields.filter((f) => typeof f === 'string' && f).slice(0, MAX_FIELDS + 1)
      : [],
    check: input.check ? { http: s(input.check.http), tcp: s(input.check.tcp), ping: s(input.check.ping) } : undefined,
  }
  if (!t.integration && !t.name) return 'A tile needs an integration or a name.'
  if (t.integration && !config?.integrations.some((i) => i.id === t.integration))
    return `There's no integration "${t.integration}" in integrations.yaml.`
  if ((t.fields?.length ?? 0) > MAX_FIELDS) return 'A tile shows up to four numbers.'
  if (t.href) {
    try {
      new URL(t.href)
    } catch {
      return 'The link needs to be a full address, like https://192.168.1.10:8989.'
    }
  }
  if (t.check && [t.check.http, t.check.tcp, t.check.ping].filter(Boolean).length > 1)
    return 'Pick one kind of check: HTTP, TCP or ping.'
  return t
}

export async function addGroupAction(input: GroupInput, expectedHash: string | null) {
  const g = cleanGroup(input)
  if (typeof g === 'string') return { ok: false, error: g } as DashboardResult
  return change(expectedHash, (doc) => addGroup(doc, g), `Added ${g.name}.`)
}

export async function updateGroupAction(gi: number, input: GroupInput, expectedHash: string | null) {
  const g = cleanGroup(input)
  if (typeof g === 'string') return { ok: false, error: g } as DashboardResult
  return change(expectedHash, (doc) => updateGroup(doc, gi, g), 'Group saved.')
}

/** Removing shifts the layout overrides of everything after it, since they're keyed by position. */
export async function removeGroupAction(gi: number, expectedHash: string | null) {
  const rt = await runtime()
  const groups = rt.config.current.config?.dashboard.groups ?? []
  return change(
    expectedHash,
    (doc) => removeGroup(doc, gi),
    'Group removed.',
    async () => {
      const overrides = await getLayoutOverrides(rt.conn)
      const ops = shiftAfterRemoval(
        overrides,
        { gi },
        { groups: groups.length, tilesInGroup: groups.map((g) => g.tiles.length) },
      )
      for (const op of ops) await setLayoutOverride(rt.conn, op.target, op.data)
    },
  )
}

export async function addTileAction(gi: number, input: TileInput, expectedHash: string | null) {
  const t = await cleanTile(input)
  if (typeof t === 'string') return { ok: false, error: t } as DashboardResult
  return change(expectedHash, (doc) => addTile(doc, gi, t), 'Tile added.')
}

export async function updateTileAction(gi: number, ti: number, input: TileInput, expectedHash: string | null) {
  const t = await cleanTile(input)
  if (typeof t === 'string') return { ok: false, error: t } as DashboardResult
  return change(expectedHash, (doc) => updateTile(doc, gi, ti, t), 'Tile saved.')
}

export async function removeTileAction(gi: number, ti: number, expectedHash: string | null) {
  const rt = await runtime()
  const groups = rt.config.current.config?.dashboard.groups ?? []
  return change(
    expectedHash,
    (doc) => removeTile(doc, gi, ti),
    'Tile removed.',
    async () => {
      const overrides = await getLayoutOverrides(rt.conn)
      const ops = shiftAfterRemoval(
        overrides,
        { gi, ti },
        { groups: groups.length, tilesInGroup: groups.map((g) => g.tiles.length) },
      )
      for (const op of ops) await setLayoutOverride(rt.conn, op.target, op.data)
    },
  )
}
