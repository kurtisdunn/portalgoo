'use server'

import { ConfigWriteError, updateConfigFile, type IntegrationInstance } from '@portalgoo/core/config'
import { createCtx, safeTest, type AnyIntegration } from '@portalgoo/core/integration'
import { revalidatePath } from 'next/cache'
import { isMap, isSeq, type Document } from 'yaml'
import { plainIssue, secretNameFor } from '@/lib/schema-form'
import { integrationRegistry } from '@/lib/server/integrations'
import { runtime } from '@/lib/server/runtime'
import { requireAdmin } from '@/lib/server/session'

export interface IntegrationInput {
  type: string
  /** Set when editing; the id can't change once saved (tiles refer to it). */
  originalId?: string
  id: string
  name?: string
  host?: string
  /** The integration's own options, from the generated form. Secret options are left out. */
  options: Record<string, unknown>
  /** New secret values by option. Missing or empty: keep what's stored. */
  secrets: Record<string, string>
  /** integrations.yaml's hash when the form was loaded. */
  expectedHash: string | null
}

export type SaveResult =
  { ok: true; message: string; id: string } | { ok: false; error: string; fieldErrors?: Record<string, string> }
export type TestConnectionResult = { ok: boolean; message: string }

const ID = /^[a-z0-9][a-z0-9-]*$/
const RESERVED = new Set(['id', 'type', 'host', 'name', 'history'])

function existingInstance(id: string | undefined, list: IntegrationInstance[]) {
  return id ? list.find((i) => i.id === id) : undefined
}

/** Secret references for each secret option: the existing name when there is one, else one made from the id. */
function secretRefs(def: AnyIntegration, id: string, existing: IntegrationInstance | undefined) {
  const refs: Record<string, string> = {}
  for (const opt of def.secrets as string[]) {
    const current = (existing as Record<string, unknown> | undefined)?.[opt] as { secret?: string } | undefined
    refs[opt] = current?.secret ?? secretNameFor(id, opt)
  }
  return refs
}

function zodFieldErrors(def: AnyIntegration, value: Record<string, unknown>) {
  const r = def.options.safeParse(value, { error: plainIssue })
  if (r.success) return { data: r.data as Record<string, unknown>, fieldErrors: undefined }
  const fieldErrors: Record<string, string> = {}
  for (const i of r.error.issues) {
    const key = String(i.path[0] ?? '_form')
    fieldErrors[key] ??= i.message
  }
  return { data: undefined, fieldErrors }
}

/** Test connection: runs the integration's `test` with the form's values, without saving anything. */
export async function testConnection(input: IntegrationInput): Promise<TestConnectionResult> {
  await requireAdmin()
  const rt = await runtime()
  const def = integrationRegistry().get(input.type)
  if (!def) return { ok: false, message: `This build of Portalgoo doesn't include the "${input.type}" integration.` }
  const config = rt.config.current.config
  const existing = existingInstance(input.originalId, config?.integrations ?? [])
  const refs = secretRefs(def, input.id || 'test', existing)
  const secrets: Record<string, string> = {}
  for (const [opt, name] of Object.entries(refs)) {
    const typed = input.secrets?.[opt]
    const value = typed ? typed : await rt.secrets.get(name)
    if (value == null) {
      const optional = def.options.shape[opt]?.safeParse(undefined).success
      if (!optional) return { ok: false, message: `Enter the ${opt} first; nothing is stored for it yet.` }
      continue
    }
    secrets[opt] = value
  }
  const withRefs = { ...input.options }
  for (const [opt, name] of Object.entries(refs)) if (secrets[opt] !== undefined) withRefs[opt] = { secret: name }
  const { data, fieldErrors } = zodFieldErrors(def, withRefs)
  if (!data)
    return {
      ok: false,
      message: `Fix the form first: ${Object.entries(fieldErrors!)
        .map(([k, v]) => `${k}: ${v}`)
        .join('; ')}`,
    }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15_000)
  try {
    const result = await safeTest(
      def,
      createCtx({
        instanceId: input.id || 'test',
        definition: def,
        options: data,
        secrets,
        log: rt.log,
        signal: controller.signal,
      }),
    )
    return { ok: result.ok, message: result.message }
  } finally {
    clearTimeout(timer)
  }
}

/** Save: secrets to the store, everything else to integrations.yaml (comments on untouched keys kept). */
export async function saveIntegration(input: IntegrationInput): Promise<SaveResult> {
  await requireAdmin()
  const rt = await runtime()
  if (!rt.config.current.writable)
    return {
      ok: false,
      error: `The config folder (${rt.env.configDir}) is read-only. Change integrations.yaml where it comes from.`,
    }
  const def = integrationRegistry().get(input.type)
  if (!def) return { ok: false, error: `This build of Portalgoo doesn't include the "${input.type}" integration.` }
  const config = rt.config.current.config
  const list = config?.integrations ?? []
  const editing = !!input.originalId
  const id = editing ? input.originalId! : (input.id ?? '').trim()
  if (!ID.test(id))
    return {
      ok: false,
      error: 'Check the id.',
      fieldErrors: { id: 'Use lower-case letters, digits and dashes, like my-sonarr.' },
    }
  if (!editing && list.some((i) => i.id === id))
    return { ok: false, error: 'Check the id.', fieldErrors: { id: `There's already an integration called "${id}".` } }
  if (editing && !list.some((i) => i.id === id))
    return { ok: false, error: `"${id}" isn't in integrations.yaml any more. Reload the page.` }
  if (input.host && !config?.hosts.some((h) => h.id === input.host))
    return {
      ok: false,
      error: 'Check the host.',
      fieldErrors: { host: `There's no host "${input.host}" in hosts.yaml.` },
    }
  for (const k of Object.keys(input.options ?? {}))
    if (RESERVED.has(k)) return { ok: false, error: `"${k}" can't be used as an option.` }

  const existing = existingInstance(id, list)
  const refs = secretRefs(def, id, existing)
  const stored = new Set((await rt.secrets.list()).map((s) => s.name))
  const options: Record<string, unknown> = { ...input.options }
  const fieldErrors: Record<string, string> = {}
  for (const [opt, name] of Object.entries(refs)) {
    const typed = input.secrets?.[opt]
    const has = !!typed || stored.has(name) || !!(existing as Record<string, unknown> | undefined)?.[opt]
    if (has) options[opt] = { secret: name }
    else if (!def.options.shape[opt]?.safeParse(undefined).success)
      fieldErrors[opt] = 'Enter a value; nothing is stored for it yet.'
  }
  if (Object.keys(fieldErrors).length) return { ok: false, error: 'Some settings need a look.', fieldErrors }
  const checked = zodFieldErrors(def, options)
  if (!checked.data) return { ok: false, error: 'Some settings need a look.', fieldErrors: checked.fieldErrors }

  const instance: Record<string, unknown> = {
    id,
    type: def.type,
    ...(input.name?.trim() ? { name: input.name.trim() } : {}),
    ...(input.host ? { host: input.host } : {}),
    ...options,
  }
  const parsed = integrationRegistry().parseInstance(instance as IntegrationInstance)
  if (!parsed.ok) return { ok: false, error: parsed.problems.join('; ') }

  try {
    // The file first, then the secrets: a refused write (the file changed meanwhile, or a bad value) must not have
    // already replaced a live secret. If storing a secret fails after the write, the tile shows "secret isn't set"
    // until the save is retried, which is visible, unlike a silently changed key.
    await updateConfigFile(rt.env.configDir, 'integrations', (doc) => writeInstance(doc, id, instance, editing), {
      expectedHash: input.expectedHash,
    })
    for (const [opt, name] of Object.entries(refs)) {
      const typed = input.secrets?.[opt]
      if (typed) await rt.secrets.set(name, typed)
    }
    await rt.config.reload()
    rt.log.info({ integration: def.type, instance: id }, editing ? 'Integration changed' : 'Integration added')
    revalidatePath('/', 'layout')
    return { ok: true, message: editing ? `Saved ${parsed.name}.` : `Added ${parsed.name}.`, id }
  } catch (e) {
    return { ok: false, error: e instanceof ConfigWriteError ? e.message : `Couldn't save: ${(e as Error).message}` }
  }
}

function writeInstance(doc: Document, id: string, instance: Record<string, unknown>, editing: boolean) {
  let seq = doc.get('integrations', true)
  if (!isSeq(seq)) {
    doc.set('integrations', doc.createNode([]))
    seq = doc.get('integrations', true)
  }
  if (!isSeq(seq)) throw new Error('integrations.yaml has no integrations list')
  const node = seq.items.find((n) => isMap(n) && n.get('id') === id)
  if (!editing || !isMap(node)) {
    const created = doc.createNode(instance)
    if (isMap(created))
      for (const pair of created.items) if (isMap(pair.value) && pair.value.has('secret')) pair.value.flow = true
    seq.add(created)
    return
  }
  // Change keys in place so comments on untouched keys survive; drop keys the form no longer sets.
  const keep = new Set(Object.keys(instance))
  for (const pair of [...node.items]) {
    const k = String((pair.key as { value?: unknown })?.value ?? pair.key)
    if (k === 'history') continue // not edited here
    if (!keep.has(k)) node.delete(k)
  }
  for (const [k, v] of Object.entries(instance)) {
    const current = node.get(k, true) as { toJSON?: () => unknown } | undefined
    const cur = current && typeof current === 'object' && 'toJSON' in current ? current.toJSON!() : current
    if (JSON.stringify(cur) === JSON.stringify(v)) continue
    const created = doc.createNode(v)
    if (isMap(created) && created.has('secret')) created.flow = true
    node.set(k, created)
  }
}

/** Remove: refused while tiles use it. Its secrets stay in the store (Settings > Keys and passwords removes them). */
export async function deleteIntegration(id: string, expectedHash: string | null): Promise<SaveResult> {
  await requireAdmin()
  const rt = await runtime()
  if (!rt.config.current.writable)
    return {
      ok: false,
      error: `The config folder (${rt.env.configDir}) is read-only. Change integrations.yaml where it comes from.`,
    }
  const config = rt.config.current.config
  const users = (config?.dashboard.groups ?? []).flatMap((g) =>
    g.tiles.filter((t) => t.integration === id).map(() => g.name),
  )
  if (users.length)
    return {
      ok: false,
      error: `${users.length} tile${users.length > 1 ? 's use' : ' uses'} "${id}" (in ${[...new Set(users)].join(', ')}). Remove ${users.length > 1 ? 'them' : 'it'} in Settings, Tiles first.`,
    }
  try {
    await updateConfigFile(
      rt.env.configDir,
      'integrations',
      (doc) => {
        const seq = doc.get('integrations', true)
        if (!isSeq(seq)) throw new Error('integrations.yaml has no integrations list')
        const i = seq.items.findIndex((n) => isMap(n) && n.get('id') === id)
        if (i < 0)
          throw new ConfigWriteError(`"${id}" isn't in integrations.yaml any more. Reload the page.`, 'changed')
        seq.items.splice(i, 1)
      },
      { expectedHash },
    )
    await rt.config.reload()
    rt.log.info({ instance: id }, 'Integration removed')
    revalidatePath('/', 'layout')
    return { ok: true, message: `Removed ${id}.`, id }
  } catch (e) {
    return { ok: false, error: e instanceof ConfigWriteError ? e.message : `Couldn't remove: ${(e as Error).message}` }
  }
}
