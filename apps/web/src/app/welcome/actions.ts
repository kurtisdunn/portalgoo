'use server'

import { ConfigWriteError, updateConfigFile } from '@portalgoo/core/config'
import { getState, setState } from '@portalgoo/db'
import { importHomepage, type ImportedSecret } from '@portalgoo/importer-homepage'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { revalidatePath } from 'next/cache'
import { parseDocument, isSeq, isMap, type Document } from 'yaml'
import { addGroup, addTile } from '@/lib/dashboard-yaml'
import { runtime } from '@/lib/server/runtime'
import { requireAdmin } from '@/lib/server/session'
import { integrationFormProps } from '@/app/settings/integrations/form-props'
import type { IntegrationFormProps } from '@/app/settings/integrations/integration-form'
import { HEALTH_CARDS, IMPORT_FILES, STARTER_RULES, STEPS, type ImportFiles, type Step } from './steps'

/**
 * The setup wizard's server side (SPEC.md "Setup wizard"). Every step writes the same YAML the settings pages do,
 * and every one is skippable. Progress is kept in jobs_state (`setup.wizard`) so the dashboard can offer to finish it.
 */

export interface WizardState {
  step: Step
  /** Finished or dismissed: the dashboard stops offering it. */
  finished: boolean
  /** Steps the admin completed rather than skipped. */
  completed: Step[]
}

const KEY = 'setup.wizard'
export type Result = { ok: true; message?: string } | { ok: false; error: string }

const fail = (e: unknown): Result => ({
  ok: false,
  error: e instanceof ConfigWriteError ? e.message : `Couldn't save: ${(e as Error).message}`,
})

export async function readWizard(): Promise<WizardState> {
  await requireAdmin()
  const rt = await runtime()
  try {
    const s = JSON.parse((await getState(rt.conn, KEY)) ?? 'null') as Partial<WizardState> | null
    if (s && STEPS.includes(s.step as Step))
      return { step: s.step as Step, finished: !!s.finished, completed: (s.completed ?? []).filter((x) => STEPS.includes(x)) }
  } catch {
    // a bad value starts over
  }
  // No record: an install set up before the wizard existed. /setup starts one for new installs.
  return { step: 'basics', finished: true, completed: [] }
}

/** Moves to a step, marking the one left as done when `completed`. */
export async function goToStep(step: Step, completedStep?: Step): Promise<WizardState> {
  await requireAdmin()
  const rt = await runtime()
  const cur = await readWizard()
  const next: WizardState = {
    step: STEPS.includes(step) ? step : 'basics',
    finished: cur.finished || step === 'done',
    completed: completedStep && !cur.completed.includes(completedStep) ? [...cur.completed, completedStep] : cur.completed,
  }
  await setState(rt.conn, KEY, JSON.stringify(next))
  return next
}

/** "Not now" on the dashboard banner, or leaving the wizard for good. */
export async function dismissWizard(): Promise<void> {
  await requireAdmin()
  const rt = await runtime()
  await setState(rt.conn, KEY, JSON.stringify({ ...(await readWizard()), finished: true }))
  revalidatePath('/')
}

async function writable(): Promise<Result | null> {
  const rt = await runtime()
  return rt.config.current.writable
    ? null
    : { ok: false, error: `The config folder (${rt.env.configDir}) is read-only, so this step can only be done in the YAML.` }
}

// ---------------------------------------------------------------------------------------------- basics

export async function saveBasics(input: { title: string; theme: string; publicView: boolean }): Promise<Result> {
  await requireAdmin()
  const ro = await writable()
  if (ro) return ro
  const rt = await runtime()
  const title = String(input.title ?? '').trim()
  if (!title || title.length > 80) return { ok: false, error: 'Give the dashboard a name of up to 80 characters.' }
  try {
    await updateConfigFile(
      rt.env.configDir,
      'portalgoo',
      (doc) => {
        doc.set('title', title)
        if (input.theme) doc.set('theme', String(input.theme))
        doc.setIn(['auth', 'publicView'], !!input.publicView)
      },
      { expectedHash: rt.config.current.files?.portalgoo.hash ?? null },
    )
    await rt.config.reload()
    revalidatePath('/', 'layout')
    return { ok: true }
  } catch (e) {
    return fail(e)
  }
}

// ---------------------------------------------------------------------------------------------- import


export type ImportPreview =
  | {
      ok: true
      groups: number
      tiles: number
      integrations: number
      secrets: ImportedSecret[]
      report: string[]
      problems: string[]
      /** True when the dashboard already has integrations or tiles that the import would replace. */
      replaces: boolean
    }
  | { ok: false; error: string }

/** Runs the importer over pasted files in a throwaway folder; nothing is written to the config. */
async function runImport(files: ImportFiles) {
  const dir = await mkdtemp(join(tmpdir(), 'portalgoo-wizard-'))
  try {
    let any = false
    for (const name of IMPORT_FILES) {
      const text = files[name]
      if (typeof text !== 'string' || !text.trim()) continue
      if (text.length > 512_000) throw new Error(`${name} is over 500 KB; is it the right file?`)
      await writeFile(join(dir, name), text, 'utf8')
      any = true
    }
    if (!files['services.yaml']?.trim()) throw new Error('Paste services.yaml at least: that is where the tiles are.')
    if (!any) throw new Error('Paste at least services.yaml.')
    return await importHomepage(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export async function previewImport(files: ImportFiles): Promise<ImportPreview> {
  await requireAdmin()
  const rt = await runtime()
  try {
    const r = await runImport(files)
    const cur = rt.config.current.config
    return {
      ok: true,
      groups: r.config.dashboard.groups.length,
      tiles: r.config.dashboard.groups.reduce((n, g) => n + g.tiles.length, 0),
      integrations: r.config.integrations.length,
      secrets: r.secrets,
      report: r.report,
      problems: r.problems,
      replaces: !!cur && (cur.integrations.length > 0 || cur.dashboard.groups.some((g) => g.tiles.length > 0)),
    }
  } catch (e) {
    return { ok: false, error: `Couldn't read that: ${(e as Error).message}` }
  }
}

const replaceWith = (text: string) => (doc: Document) => {
  // The importer's header names the folder it read: here that's a throwaway temp folder, so say where it came from.
  const next = parseDocument(text.replace(/\(portalgoo-wizard-[^)]*\) by portalgoo import homepage/, 'in the setup wizard'))
  doc.contents = next.contents
}

/**
 * Writes the import over integrations.yaml and dashboard.yaml (portalgoo.yaml keeps the Basics step's choices). Asks
 * for `replace` when there's something there to lose.
 */
export async function applyImport(files: ImportFiles, replace: boolean): Promise<Result> {
  await requireAdmin()
  const ro = await writable()
  if (ro) return ro
  const rt = await runtime()
  try {
    const r = await runImport(files)
    if (r.problems.length) return { ok: false, error: `The import has problems: ${r.problems.slice(0, 3).join('; ')}` }
    const cur = rt.config.current.config
    const has = !!cur && (cur.integrations.length > 0 || cur.dashboard.groups.some((g) => g.tiles.length > 0))
    if (has && !replace) return { ok: false, error: 'This replaces the tiles and integrations you have. Tick the box to go ahead.' }
    await updateConfigFile(rt.env.configDir, 'integrations', replaceWith(r.files['integrations.yaml']), {
      expectedHash: rt.config.current.files?.integrations.hash ?? null,
    })
    await updateConfigFile(
      rt.env.configDir,
      'dashboard',
      (doc) => {
        // Keep widgets the dashboard already had (the health row) unless the import brings its own.
        const keep = doc.get('widgets', true)
        replaceWith(r.files['dashboard.yaml'])(doc)
        const now = doc.get('widgets', true)
        if (isSeq(keep) && keep.items.length && (!isSeq(now) || !now.items.length)) doc.set('widgets', keep)
      },
      { expectedHash: rt.config.current.files?.dashboard.hash ?? null },
    )
    await rt.config.reload()
    rt.log.info({ integrations: r.config.integrations.length }, 'Homepage config imported in the setup wizard')
    revalidatePath('/', 'layout')
    const n = r.config.dashboard.groups.reduce((t, g) => t + g.tiles.length, 0)
    const k = r.config.integrations.length
    return { ok: true, message: `Imported ${n} tile${n === 1 ? '' : 's'} and ${k} integration${k === 1 ? '' : 's'}.` }
  } catch (e) {
    await rt.config.reload().catch(() => undefined)
    return fail(e)
  }
}

// ---------------------------------------------------------------------------------------------- apps

export async function wizardIntegrationProps(type: string): Promise<IntegrationFormProps | null> {
  await requireAdmin()
  return integrationFormProps(String(type))
}

// ---------------------------------------------------------------------------------------------- health


/** Puts a health row first on the dashboard with these cards, or changes the one that's there. */
export async function saveHealthRow(cards: string[]): Promise<Result> {
  await requireAdmin()
  const ro = await writable()
  if (ro) return ro
  const rt = await runtime()
  const chosen = HEALTH_CARDS.filter((c) => cards.includes(c))
  if (!chosen.length) return { ok: false, error: 'Pick at least one card, or skip this step.' }
  try {
    await updateConfigFile(
      rt.env.configDir,
      'dashboard',
      (doc) => {
        let widgets = doc.get('widgets', true)
        if (!isSeq(widgets)) {
          doc.set('widgets', doc.createNode([]))
          widgets = doc.get('widgets', true)
        }
        if (!isSeq(widgets)) throw new Error('dashboard.yaml has no widgets list')
        widgets.flow = false // an empty `widgets: []` would otherwise keep the new entry on one line
        const existing = widgets.items.find((w) => isMap(w) && w.get('type') === 'health')
        const cardsNode = doc.createNode([...chosen])
        if (isSeq(cardsNode)) cardsNode.flow = true
        if (isMap(existing)) existing.set('cards', cardsNode)
        else {
          const node = doc.createNode({ type: 'health', cards: [...chosen] })
          const c = isMap(node) ? node.get('cards', true) : null
          if (isSeq(c)) c.flow = true
          widgets.items.unshift(node)
        }
      },
      { expectedHash: rt.config.current.files?.dashboard.hash ?? null },
    )
    await rt.config.reload()
    revalidatePath('/', 'layout')
    return { ok: true }
  } catch (e) {
    return fail(e)
  }
}

// ---------------------------------------------------------------------------------------------- alerts

export type ChannelInput =
  | { type: 'ntfy'; url: string; topic: string }
  | { type: 'email'; host: string; port: number; username: string; from: string; to: string }
  | { type: 'discord' }
  | { type: 'webhook'; url: string }


/**
 * Writes the first channel and the chosen starter rules into alerts.yaml (made if missing). Secrets (an SMTP
 * password, a Discord webhook URL) are referenced by name: the wizard saves their values with Settings > Keys and passwords'
 * action first.
 */
export async function saveAlerts(channel: ChannelInput, rules: string[], quietHours: string): Promise<Result> {
  await requireAdmin()
  const ro = await writable()
  if (ro) return ro
  const rt = await runtime()
  const NAMES = { ntfy: 'Phone (ntfy)', email: 'Email', discord: 'Discord', webhook: 'Webhook' } as const
  const ch: Record<string, unknown> = { id: 'main', name: NAMES[channel.type], type: channel.type }
  if (channel.type === 'ntfy') Object.assign(ch, { url: channel.url || 'https://ntfy.sh', topic: channel.topic })
  if (channel.type === 'email')
    Object.assign(ch, {
      host: channel.host,
      port: Number(channel.port) || 587,
      ...(channel.username ? { username: channel.username, password: { secret: 'alerts_smtp_password' } } : {}),
      from: channel.from,
      to: channel.to
        .split(/[,\s]+/)
        .map((x) => x.trim())
        .filter(Boolean),
    })
  if (channel.type === 'discord') ch.url = { secret: 'alerts_discord_webhook' }
  if (channel.type === 'webhook') ch.url = channel.url
  const chosen = STARTER_RULES.filter((r) => rules.includes(r.id))
  try {
    await updateConfigFile(
      rt.env.configDir,
      'alerts',
      (doc) => {
        const cur = (doc.toJS() ?? {}) as { channels?: { id: string }[]; rules?: { id: string }[] }
        const channels = [...(cur.channels ?? []).filter((c) => c.id !== 'main'), ch]
        const ids = new Set((cur.rules ?? []).map((r) => r.id))
        const all = [...(cur.rules ?? []), ...chosen.filter((r) => !ids.has(r.id))]
        const next = doc.createNode({
          channels,
          rules: all,
          ...(quietHours ? { quietHours } : {}),
        })
        doc.contents = next
      },
      { expectedHash: rt.config.current.files?.alerts?.hash ?? null },
    )
    await rt.config.reload()
    revalidatePath('/settings/alerts')
    return { ok: true }
  } catch (e) {
    return fail(e)
  }
}

/** After an app is added in the wizard: a tile for it in the "Apps" group (made if missing), unless it has one. */
export async function addTileFor(instanceId: string): Promise<Result> {
  await requireAdmin()
  const ro = await writable()
  if (ro) return ro
  const rt = await runtime()
  const config = rt.config.current.config
  if (!config?.integrations.some((i) => i.id === instanceId)) return { ok: false, error: `No integration "${instanceId}".` }
  if (config.dashboard.groups.some((g) => g.tiles.some((t) => t.integration === instanceId))) return { ok: true }
  try {
    await updateConfigFile(
      rt.env.configDir,
      'dashboard',
      (doc) => {
        let gi = config.dashboard.groups.findIndex((g) => g.name === 'Apps')
        if (gi < 0) {
          addGroup(doc, { name: 'Apps' })
          const groups = doc.get('groups', true)
          gi = isSeq(groups) ? groups.items.length - 1 : 0
        }
        addTile(doc, gi, { integration: instanceId })
      },
      { expectedHash: rt.config.current.files?.dashboard.hash ?? null },
    )
    await rt.config.reload()
    revalidatePath('/', 'layout')
    return { ok: true }
  } catch (e) {
    return fail(e)
  }
}
