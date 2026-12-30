import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { isMap, isScalar, isSeq, LineCounter, parseDocument, type Document, type Node } from 'yaml'
import type { z } from 'zod'
import { configErrors, FILE_NAMES, FILES, type FileName, type PortalgooConfig } from './schema'

export const EXTENSIONS = ['.yaml', '.yml', '.json'] as const

export interface ConfigProblem {
  file: string // "dashboard.yaml", or "config" for cross-file problems
  line?: number
  path?: string // "groups.0.tiles.2.span"
  message: string
}

export interface FileInfo {
  name: FileName
  path: string | null // null when the file doesn't exist (defaults apply)
  hash: string | null // sha256 of the content, for the writer's "changed since you loaded it" check
}

export type LoadResult =
  | { ok: true; config: PortalgooConfig; files: Record<FileName, FileInfo> }
  | { ok: false; problems: ConfigProblem[]; files: Record<FileName, FileInfo> }

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')

/** Finds the one file for each name. Two files for the same name (hosts.yaml and hosts.json) is a problem. */
export async function locateFiles(dir: string): Promise<{ files: Record<FileName, string | null>; problems: ConfigProblem[] }> {
  let entries: string[] = []
  try {
    entries = await readdir(dir)
  } catch (e) {
    const err = e as NodeJS.ErrnoException
    if (err.code !== 'ENOENT') return { files: emptyPaths(), problems: [{ file: 'config', message: `Can't read ${dir}: ${err.message}` }] }
  }
  const files = emptyPaths()
  const problems: ConfigProblem[] = []
  for (const name of FILE_NAMES) {
    const found = EXTENSIONS.map((ext) => name + ext).filter((f) => entries.includes(f))
    if (found.length > 1) problems.push({ file: found.join(', '), message: `Keep only one of ${found.join(' and ')}.` })
    files[name] = found[0] ? join(dir, found[0]) : null
  }
  return { files, problems }
}

function emptyPaths(): Record<FileName, string | null> {
  return { portalgoo: null, hosts: null, integrations: null, dashboard: null, alerts: null }
}

/** Replaces ${VAR} in every string scalar. Unknown variables are problems, not empty strings. */
function substituteEnv(doc: Document, env: Record<string, string | undefined>, problems: string[]) {
  const visit = (node: unknown) => {
    if (isMap(node) || isSeq(node)) for (const item of node.items) visit(isMap(node) ? (item as { value: unknown }).value : item)
    else if (isScalar(node) && typeof node.value === 'string' && node.value.includes('${')) {
      node.value = node.value.replace(/\$\{([A-Z0-9_]+)\}/g, (_, name: string) => {
        const v = env[name]
        if (v === undefined) {
          problems.push(`\${${name}} isn't set in the environment.`)
          return ''
        }
        return v
      })
    }
  }
  visit(doc.contents)
}

/** Finds the line of a Zod issue path in the YAML document, falling back to the nearest parent that exists. */
function lineOf(doc: Document, counter: LineCounter, path: PropertyKey[]): number | undefined {
  for (let n = path.length; n >= 0; n--) {
    const node = doc.getIn(path.slice(0, n) as (string | number)[], true) as Node | undefined
    if (node && node.range) return counter.linePos(node.range[0]).line
  }
  return undefined
}

export async function loadFile<N extends FileName>(
  name: N,
  path: string | null,
  env: Record<string, string | undefined>,
): Promise<{ value?: z.output<(typeof FILES)[N]>; info: FileInfo; problems: ConfigProblem[] }> {
  const schema = FILES[name]
  if (!path) return { value: schema.parse({}) as z.output<(typeof FILES)[N]>, info: { name, path: null, hash: null }, problems: [] }
  const file = path.split('/').pop()!
  const text = await readFile(path, 'utf8')
  const info: FileInfo = { name, path, hash: sha256(text) }
  const counter = new LineCounter()
  const doc = parseDocument(text, { lineCounter: counter, prettyErrors: false })
  if (doc.errors.length)
    return {
      info,
      problems: doc.errors.map((e) => ({ file, line: counter.linePos(e.pos[0]).line, message: e.message.split('\n')[0]! })),
    }
  const envProblems: string[] = []
  substituteEnv(doc, env, envProblems)
  if (envProblems.length) return { info, problems: envProblems.map((message) => ({ file, message })) }
  const parsed = schema.safeParse(doc.toJS() ?? {}, { error: configErrors })
  if (!parsed.success)
    return {
      info,
      problems: parsed.error.issues.map((i) => ({
        file,
        line: lineOf(doc, counter, i.path),
        path: i.path.join('.'),
        message: i.message,
      })),
    }
  return { value: parsed.data as z.output<(typeof FILES)[N]>, info, problems: [] }
}

/** Checks that ids are unique and references point at something that exists. */
export function crossCheck(config: PortalgooConfig, files: Record<FileName, FileInfo>): ConfigProblem[] {
  const problems: ConfigProblem[] = []
  const fileName = (n: FileName) => files[n].path?.split('/').pop() ?? `${n}.yaml`
  const dupes = (ids: string[]) => ids.filter((id, i) => ids.indexOf(id) !== i)
  for (const id of new Set(dupes(config.hosts.map((h) => h.id))))
    problems.push({ file: fileName('hosts'), message: `Two hosts have the id "${id}". Ids must be unique.` })
  for (const id of new Set(dupes(config.integrations.map((i) => i.id))))
    problems.push({ file: fileName('integrations'), message: `Two integrations have the id "${id}". Ids must be unique.` })
  for (const name of new Set(dupes(config.dashboard.groups.map((g) => g.name))))
    problems.push({ file: fileName('dashboard'), message: `Two groups are called "${name}". Group names must be unique.` })
  const hostIds = new Set(config.hosts.map((h) => h.id))
  config.integrations.forEach((i, n) => {
    if (i.host && !hostIds.has(i.host))
      problems.push({ file: fileName('integrations'), path: `integrations.${n}.host`, message: `No host has the id "${i.host}".` })
  })
  const instanceIds = new Set(config.integrations.map((i) => i.id))
  config.dashboard.groups.forEach((g, gi) =>
    g.tiles.forEach((t, ti) => {
      if (t.integration && !instanceIds.has(t.integration))
        problems.push({
          file: fileName('dashboard'),
          path: `groups.${gi}.tiles.${ti}.integration`,
          message: `No integration has the id "${t.integration}". Add it in integrations.yaml or Settings > Apps.`,
        })
    }),
  )
  const sp = config.settings.statusPage
  sp?.services.forEach((sid, n) => {
    if (!instanceIds.has(sid))
      problems.push({ file: fileName('portalgoo'), path: `statusPage.services.${n}`, message: `No integration has the id "${sid}".` })
  })
  sp?.hosts.forEach((hid, n) => {
    if (!hostIds.has(hid)) problems.push({ file: fileName('portalgoo'), path: `statusPage.hosts.${n}`, message: `No host has the id "${hid}".` })
  })
  if (config.alerts) {
    const channels = new Set(config.alerts.channels.map((c) => c.id))
    for (const cid of new Set(dupes(config.alerts.channels.map((c) => c.id))))
      problems.push({ file: fileName('alerts'), message: `Two channels have the id "${cid}". Ids must be unique.` })
    for (const rid of new Set(dupes(config.alerts.rules.map((r) => r.id))))
      problems.push({ file: fileName('alerts'), message: `Two rules have the id "${rid}". Ids must be unique.` })
    config.alerts.rules.forEach((r, n) => {
      for (const c of r.notify ?? [])
        if (!channels.has(c)) problems.push({ file: fileName('alerts'), path: `rules.${n}.notify`, message: `No channel has the id "${c}".` })
      for (const h of 'hosts' in r ? (r.hosts ?? []) : [])
        if (!hostIds.has(h)) problems.push({ file: fileName('alerts'), path: `rules.${n}.hosts`, message: `No host has the id "${h}".` })
      for (const i of 'instances' in r ? (r.instances ?? []) : [])
        if (!instanceIds.has(i))
          problems.push({ file: fileName('alerts'), path: `rules.${n}.instances`, message: `No integration has the id "${i}".` })
    })
  }
  config.hosts.forEach((h, n) => {
    if (!h.agent && !h.ping)
      problems.push({ file: fileName('hosts'), path: `hosts.${n}`, message: `${h.name} has no agent and no ping address, so Portalgoo can't tell if it's up.` })
  })
  return problems
}

export async function loadConfig(dir: string, env: Record<string, string | undefined> = process.env): Promise<LoadResult> {
  const located = await locateFiles(dir)
  const results = await Promise.all(FILE_NAMES.map((n) => loadFile(n, located.files[n], env)))
  const files = Object.fromEntries(results.map((r, i) => [FILE_NAMES[i], r.info])) as Record<FileName, FileInfo>
  const problems = [...located.problems, ...results.flatMap((r) => r.problems)]
  if (problems.length) return { ok: false, problems, files }
  const [portalgoo, hosts, integrations, dashboard, alerts] = results.map((r) => r.value)
  const config: PortalgooConfig = {
    settings: portalgoo as PortalgooConfig['settings'],
    hosts: (hosts as { hosts: PortalgooConfig['hosts'] }).hosts,
    integrations: (integrations as { integrations: PortalgooConfig['integrations'] }).integrations,
    dashboard: dashboard as PortalgooConfig['dashboard'],
    alerts: alerts as PortalgooConfig['alerts'],
  }
  const cross = crossCheck(config, files)
  return cross.length ? { ok: false, problems: cross, files } : { ok: true, config, files }
}

export function formatProblem(p: ConfigProblem): string {
  return `${p.file}${p.line ? ` line ${p.line}` : ''}${p.path ? ` (${p.path})` : ''}: ${p.message}`
}
