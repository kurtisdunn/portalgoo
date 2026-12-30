'use server'

import { ConfigWriteError, updateConfigFile } from '@portalgoo/core/config'
import { clearLayoutOverrides, getLayoutOverrides, setLayoutOverride } from '@portalgoo/db'
import { revalidatePath } from 'next/cache'
import { MAX_SPAN, ORDER_MAX, ORDER_MIN, type LayoutOverride } from '@/lib/dashboard-layout'
import { isMap, isSeq } from 'yaml'
import { addGroup, addTile, foldLayout } from '@/lib/dashboard-yaml'
import { currentLayout } from '@/lib/server/dashboard'
import { discovery } from '@/lib/server/discovery'
import { runtime } from '@/lib/server/runtime'
import { requireAdmin } from '@/lib/server/session'

export type LayoutResult = { ok: true; message?: string } | { ok: false; error: string }

const TARGET = /^(group:\d+|tile:\d+\.\d+)$/

function clean(patch: LayoutOverride): LayoutOverride {
  const out: LayoutOverride = {}
  if (patch.order !== undefined && Number.isInteger(patch.order) && patch.order >= ORDER_MIN && patch.order <= ORDER_MAX)
    out.order = patch.order
  if (patch.span !== undefined && Number.isInteger(patch.span) && patch.span >= 1 && patch.span <= MAX_SPAN)
    out.span = patch.span
  if (typeof patch.collapsed === 'boolean') out.collapsed = patch.collapsed
  return out
}

/**
 * Saves editor changes to layout_overrides as they happen. Each entry is merged into what's stored for its target.
 * Values pinned in dashboard.yaml are ignored when the page renders, so a stale override can't beat the YAML.
 */
export async function saveLayout(changes: Array<{ target: string; patch: LayoutOverride }>): Promise<LayoutResult> {
  await requireAdmin()
  if (!Array.isArray(changes) || changes.length > 500) return { ok: false, error: 'That change is too big to save.' }
  const rt = await runtime()
  try {
    const existing = await getLayoutOverrides(rt.conn)
    for (const { target, patch } of changes) {
      if (typeof target !== 'string' || !TARGET.test(target))
        return { ok: false, error: `Unknown layout item ${target}.` }
      await setLayoutOverride(rt.conn, target, { ...existing[target], ...clean(patch ?? {}) })
    }
    revalidatePath('/')
    return { ok: true }
  } catch (e) {
    rt.log.error({ err: e }, 'Saving the layout failed')
    return { ok: false, error: "Couldn't save the layout. Check the database connection and try again." }
  }
}

/** Write to YAML: folds the overrides into dashboard.yaml (comments kept) and clears them. */
export async function writeLayoutToYaml(): Promise<LayoutResult> {
  await requireAdmin()
  const rt = await runtime()
  if (!rt.config.current.writable)
    return {
      ok: false,
      error: `The config folder (${rt.env.configDir}) is read-only, so the layout can only live in the database.`,
    }
  const current = await currentLayout()
  if (!current) return { ok: false, error: 'The config has problems; fix them before writing the layout.' }
  try {
    await updateConfigFile(rt.env.configDir, 'dashboard', (doc) => foldLayout(doc, current.layout, current.overrides), {
      expectedHash: rt.config.current.files?.dashboard.hash ?? null,
    })
    await clearLayoutOverrides(rt.conn)
    await rt.config.reload()
    revalidatePath('/', 'layout')
    return { ok: true, message: 'Layout written to dashboard.yaml.' }
  } catch (e) {
    return {
      ok: false,
      error: e instanceof ConfigWriteError ? e.message : `Couldn't write the layout: ${(e as Error).message}`,
    }
  }
}

/** Reset: drops every override, back to dashboard.yaml as written. */
export async function resetLayout(): Promise<LayoutResult> {
  await requireAdmin()
  const rt = await runtime()
  await clearLayoutOverrides(rt.conn)
  revalidatePath('/', 'layout')
  return { ok: true, message: 'Layout reset to dashboard.yaml.' }
}

/**
 * Turns a discovered tile (Docker discovery) into a normal one: its instance goes into integrations.yaml and the tile
 * into dashboard.yaml, in the group of the same name (made if needed). From then on its labels are ignored.
 */
export async function adoptDiscovered(tileId: string): Promise<LayoutResult> {
  await requireAdmin()
  const rt = await runtime()
  if (!rt.config.current.writable)
    return { ok: false, error: `The config folder (${rt.env.configDir}) is read-only, so the tile can't be written.` }
  const m = /^(\d{1,4})\.(\d{1,4})$/.exec(typeof tileId === 'string' ? tileId : '')
  const d = await discovery(rt)
  const yaml = rt.config.current.config
  if (!m || !d || !yaml) return { ok: false, error: 'That tile is gone; reload the page.' }
  const group = d.config.dashboard.groups[Number(m[1])]
  const tile = group?.tiles[Number(m[2])]
  const found = tile && d.discovered.get(tile)
  if (!group || !tile || !found) return { ok: false, error: "That tile isn't a discovered one any more; reload the page." }
  const instance = tile.integration ? d.config.integrations.find((i) => i.id === tile.integration) : undefined
  const { description, ...rest } = tile
  const input = { ...rest, ...(description && description !== `Stopped (${found.stopped})` ? { description } : {}) }
  try {
    if (instance)
      await updateConfigFile(
        rt.env.configDir,
        'integrations',
        (doc) => {
          if (!isSeq(doc.get('integrations', true))) doc.set('integrations', doc.createNode([]))
          const seq = doc.get('integrations', true)
          if (!isSeq(seq)) throw new Error('integrations.yaml has no integrations list')
          const node = doc.createNode(instance)
          if (isMap(node))
            for (const pair of node.items) if (isMap(pair.value) && pair.value.has('secret')) pair.value.flow = true
          seq.add(node)
        },
        { expectedHash: rt.config.current.files?.integrations.hash ?? null },
      )
    const gi = yaml.dashboard.groups.findIndex((g) => g.name.toLowerCase() === group.name.toLowerCase())
    await updateConfigFile(
      rt.env.configDir,
      'dashboard',
      (doc) => {
        let at = gi
        if (at < 0) {
          addGroup(doc, { name: group.name })
          const groups = doc.get('groups', true)
          at = isSeq(groups) ? groups.items.length - 1 : 0
        }
        addTile(doc, at, input)
      },
      { expectedHash: rt.config.current.files?.dashboard.hash ?? null },
    )
    await rt.config.reload()
    rt.log.info({ host: found.host, container: found.container }, 'Discovered tile written to YAML')
    revalidatePath('/', 'layout')
    return { ok: true, message: `${instance?.name ?? tile.name ?? 'The tile'} is in dashboard.yaml now.` }
  } catch (e) {
    await rt.config.reload().catch(() => undefined)
    return {
      ok: false,
      error: e instanceof ConfigWriteError ? e.message : `Couldn't write the tile: ${(e as Error).message}`,
    }
  }
}
