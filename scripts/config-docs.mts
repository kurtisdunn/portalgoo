/**
 * Writes the configuration reference (docs/configuration.md) from the same Zod schemas Portalgoo validates with, so the
 * reference can't drift from the code: the four config files, then every built-in integration's options and fields.
 *
 *   pnpm exec tsx scripts/config-docs.mts           write docs/configuration.md
 *   pnpm exec tsx scripts/config-docs.mts --check   exit 1 if docs/configuration.md is out of date (for CI)
 *
 * Imports by relative path, and Zod through the integrations package, because the repo root has no dependencies.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { FILE_NAMES, jsonSchemaFor } from '../packages/core/src/config/index'
import { builtinIntegrations } from '../packages/integrations/src/index'

type Schema = {
  type?: string | string[]
  description?: string
  default?: unknown
  enum?: unknown[]
  const?: unknown
  properties?: Record<string, Schema>
  required?: string[]
  items?: Schema
  anyOf?: Schema[]
  oneOf?: Schema[]
  pattern?: string
  format?: string
  minimum?: number
  maximum?: number
  minLength?: number
  maxItems?: number
}

const ROOT = resolve(import.meta.dirname, '..')
// Zod as the integrations package resolves it (the repo root has no dependencies of its own).
const { z } = createRequire(join(ROOT, 'packages/integrations/package.json'))('zod') as typeof import('zod')
const OUT = join(ROOT, 'docs/configuration.md')
const SAFE_INT = 9007199254740991

const isSecretRef = (s: Schema) =>
  s.type === 'object' && !!s.properties?.secret && Object.keys(s.properties).length === 1

/** Plain words for a schema's type. */
function typeOf(s: Schema): string {
  if (isSecretRef(s)) return 'secret reference'
  const alts = s.anyOf ?? s.oneOf
  if (alts) return [...new Set(alts.map(typeOf))].join(' or ')
  if (s.enum) return s.enum.map((v) => `\`${String(v)}\``).join(', ')
  if (s.const !== undefined) return `\`${String(s.const)}\``
  if (s.type === 'array') return s.items ? `list of ${plural(typeOf(s.items))}` : 'list'
  if (s.type === 'integer') return 'whole number'
  if (s.type === 'string' && s.format === 'uri') return 'URL'
  if (s.type === 'string' && s.pattern?.includes('(s|m|h|d|w)')) return 'duration'
  if (Array.isArray(s.type)) return s.type.join(' or ')
  return s.type ?? 'any'
}

function plural(t: string): string {
  if (t.endsWith('object')) return 'objects'
  if (t === 'string') return 'strings'
  if (t === 'URL') return 'URLs'
  if (t === 'whole number') return 'whole numbers'
  if (t === 'secret reference') return 'secret references'
  return t
}

function limits(s: Schema): string[] {
  const out: string[] = []
  if (s.minimum !== undefined && s.maximum !== undefined && Math.abs(s.maximum) !== SAFE_INT)
    out.push(`${s.minimum} to ${s.maximum}`)
  if (s.maxItems !== undefined) out.push(`at most ${s.maxItems}`)
  if (s.type === 'string' && s.pattern && !s.pattern.includes('(s|m|h|d|w)') && !isSecretRef(s))
    out.push(`matches \`${s.pattern}\``)
  return out
}

function defaultOf(s: Schema): string {
  if (s.default === undefined) return ''
  if (typeof s.default === 'object' && s.default && Object.keys(s.default).length === 0 && !Array.isArray(s.default))
    return ''
  if (Array.isArray(s.default) && s.default.length === 0) return 'none'
  return `\`${JSON.stringify(s.default).replace(/\|/g, '\\|')}\``
}

const cell = (t: string) =>
  t.replace(/\|/g, '\\|').replace(/\n/g, ' ').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const GENERIC_DURATION = 'A duration: a number and s, m, h, d or w'

/** One row per key, nested objects and lists of objects flattened to dotted paths. */
function rows(s: Schema, prefix = ''): string[][] {
  const out: string[][] = []
  for (const [key, prop] of Object.entries(s.properties ?? {})) {
    const path = prefix ? `${prefix}.${key}` : key
    const required = s.required?.includes(key) ? 'yes' : ''
    const description = prop.description === GENERIC_DURATION ? undefined : prop.description
    const meaning = [description, ...limits(prop)].filter(Boolean).join('. ')
    out.push([`\`${path}\``, typeOf(prop), required, defaultOf(prop), meaning])
    if (prop.type === 'object' && prop.properties && !isSecretRef(prop)) out.push(...rows(prop, path))
    if (prop.type === 'array' && prop.items?.type === 'object' && prop.items.properties)
      out.push(...rows(prop.items, `${path}[]`))
  }
  return out
}

function table(r: string[][]): string {
  return [
    '| Key | Type | Required | Default | Meaning |',
    '|---|---|---|---|---|',
    ...r.map((row) => `| ${row.map(cell).join(' | ')} |`),
  ].join('\n')
}

const FILE_INTRO: Record<string, string> = {
  portalgoo: 'Site settings: title, theme, sign-in, history retention, polling, plugins.',
  hosts: 'The machines Portalgoo watches. Hosts with `agent: true` report through the agent; others can be pinged.',
  integrations:
    'Connections to apps. Each instance has the common keys below plus the options of its `type`, listed under [Integrations](#integrations).',
  dashboard: 'What the page shows: widgets, groups of tiles and footer links.',
}

function integrationsSection(): string {
  const parts: string[] = []
  const list = [...builtinIntegrations].sort((a, b) => a.type.localeCompare(b.type))
  parts.push(
    'Every instance in `integrations.yaml` takes `id`, `type`, and optionally `host`, `name` and `history`, plus the options below. ' +
      'Secret options take a secret reference, `{ secret: <name> }`, never the value itself.',
    '',
    '| Type | Name | Category |',
    '|---|---|---|',
    ...list.map((d) => `| [\`${d.type}\`](#${d.type}) | ${d.name} | ${d.category} |`),
  )
  for (const d of list) {
    parts.push('', `### ${d.type}`, '')
    parts.push(`${d.name}${d.docsUrl ? ` (${d.docsUrl})` : ''}.`, '')
    const schema = z.toJSONSchema(d.options, { io: 'input', unrepresentable: 'any' }) as Schema
    const r = rows(schema)
    parts.push(r.length ? table(r) : 'No options.', '')
    const fields = Object.entries(d.fields as Record<string, { label: string; format?: string; description?: string }>)
    if (fields.length) {
      parts.push(
        `Fields for tiles (default: ${d.defaultFields.map((f: string) => `\`${f}\``).join(', ') || 'none'}):`,
        '',
        '| Field | Label | Format | Meaning |',
        '|---|---|---|---|',
        ...fields.map(([k, f]) => `| \`${k}\` | ${cell(f.label)} | ${f.format ?? ''} | ${cell(f.description ?? '')} |`),
      )
    }
    if (typeof d.fieldsFor === 'function') parts.push('', 'An instance can declare more fields in its own options.')
    const history = Object.keys(d.history ?? {})
    if (history.length) parts.push('', `History: ${history.map((h) => `\`${h}\``).join(', ')}.`)
  }
  return parts.join('\n')
}

function render(): string {
  const parts = [
    '# Configuration reference',
    '',
    'Generated from the schemas in `packages/core/src/config/schema.ts` and the built-in integrations by ' +
      '`scripts/config-docs.mts`. Do not edit by hand; run `pnpm exec tsx scripts/config-docs.mts` after changing a schema.',
    '',
    'Portalgoo reads four files from its config folder (`PORTALGOO_CONFIG_DIR`, `/config` in Docker). Each is optional and ' +
      'may be `.yaml`, `.yml` or `.json`. Any string can refer to an environment variable as `${NAME}`. ' +
      'For editor autocomplete, start a file with `# yaml-language-server: $schema=<PORTALGOO_PUBLIC_URL>/schema/<file>.json`.',
    '',
    'Durations are a number and a unit: `15s`, `5m`, `2h`, `2d`, `52w`.',
    '',
  ]
  for (const name of FILE_NAMES) {
    const s = jsonSchemaFor(name) as Schema
    parts.push(`## ${name}.yaml`, '', FILE_INTRO[name] ?? '', '', table(rows(s)), '')
  }
  parts.push('## Integrations', '', integrationsSection(), '')
  return parts.join('\n')
}

const text = render()
if (process.argv.includes('--check')) {
  const current = await readFile(OUT, 'utf8').catch(() => '')
  if (current !== text) {
    console.error('docs/configuration.md is out of date. Run: pnpm exec tsx scripts/config-docs.mts')
    process.exit(1)
  }
  console.log('docs/configuration.md is up to date.')
} else {
  await writeFile(OUT, text)
  console.log(`Wrote ${OUT}`)
}
