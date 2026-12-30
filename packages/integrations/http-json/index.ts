/**
 * http-json: any URL that answers JSON, with fields picked out by JSONPath (SPEC.md "Integrations"). The fields are
 * declared on the instance, so the definition reads them with `fieldsFor`.
 *
 * ```yaml
 * - id: status-json
 *   type: http-json
 *   url: http://server.example.home:8080/status.json
 *   fields:
 *     jobs: { path: $.queue.length, label: Jobs, format: integer }
 * ```
 */
import { defineIntegration, secretOption, type Ctx, type FieldDef } from '@portalgoo/core/integration'
import { FORMATS } from '@portalgoo/core/format'
import { z } from 'zod'
import { JsonPathError, parsePath, readPath } from '../src/jsonpath'
import { explain } from '../src/lib'
import { iconPath } from '../src/icons'

const fieldOption = z
  .object({
    path: z
      .string()
      .min(1)
      .refine(
        (p) => {
          try {
            parsePath(p)
            return true
          } catch {
            return false
          }
        },
        { message: 'Use a JSONPath like $.queue.length or $.items[0].name' },
      )
      .describe('JSONPath to the value: $.queue.length'),
    label: z.string().min(1).describe('Short label under the number'),
    format: z.enum(FORMATS).default('number'),
    unit: z.string().optional().describe('Word after the number, for number, integer and perSecond'),
  })
  .strict()

const options = z.object({
  url: z.string().url().describe('Address that answers JSON'),
  method: z.enum(['GET', 'POST']).default('GET'),
  headers: z.record(z.string(), z.string()).default({}).describe('Extra request headers (no secrets here)'),
  body: z.string().optional().describe('Request body, for POST'),
  apiKey: secretOption('Optional secret sent in a header').optional(),
  apiKeyHeader: z.string().default('Authorization').describe('Header that carries the secret'),
  apiKeyPrefix: z.string().default('').describe('Text before the secret, like "Bearer "'),
  fields: z
    .record(z.string().regex(/^[a-z][a-z0-9_]*$/, 'Field names use lower-case letters, digits and _'), fieldOption)
    .refine((f) => Object.keys(f).length > 0, 'Declare at least one field')
    .describe('Values to show, by name'),
})

const NUMERIC = new Set([
  'number',
  'integer',
  'percent',
  'bytes',
  'bytesPerSecond',
  'bitsPerSecond',
  'perSecond',
  'celsius',
  'duration',
  'timestamp',
  'ratio',
])

/** A value read from the answer, as a tile shows it: numbers for numeric formats, text otherwise. */
function toFieldValue(v: unknown, format: string): number | string | null {
  if (v == null) return null
  if (typeof v === 'boolean') return NUMERIC.has(format) ? (v ? 1 : 0) : v ? 'Yes' : 'No'
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string') {
    // Dates as JSON usually carries them, "2026-12-04T05:32:23+00:00", read as epoch seconds.
    if (format === 'timestamp' && /^\d{4}-\d{2}-\d{2}T/.test(v)) {
      const ms = Date.parse(v)
      return Number.isFinite(ms) ? Math.round(ms / 1000) : null
    }
    if (NUMERIC.has(format)) {
      const n = Number(v)
      return v.trim() !== '' && Number.isFinite(n) ? n : null
    }
    return v
  }
  if (Array.isArray(v)) return v.length
  return null
}

async function call(ctx: Ctx<typeof options, 'apiKey'>): Promise<unknown> {
  const o = ctx.options
  const headers: Record<string, string> = { ...o.headers }
  if (ctx.secrets.apiKey) headers[o.apiKeyHeader] = `${o.apiKeyPrefix}${ctx.secrets.apiKey}`
  if (o.body && !Object.keys(headers).some((h) => h.toLowerCase() === 'content-type'))
    headers['content-type'] = 'application/json'
  try {
    return await ctx.fetchJson<unknown>(o.url, {
      method: o.method,
      headers,
      body: o.method === 'POST' ? o.body : undefined,
    })
  } catch (e) {
    explain(e, 'JSON endpoint', ctx.secrets.apiKey ? 'API key' : undefined)
  }
}

export default defineIntegration({
  type: 'http-json',
  name: 'JSON endpoint',
  icon: iconPath('http-json'),
  category: 'other',
  options,
  secrets: ['apiKey'],
  fields: {},
  fieldsFor: (o) =>
    Object.fromEntries(
      Object.entries(o.fields ?? {}).map(([k, f]): [string, FieldDef] => [
        k,
        { label: f.label, format: f.format, unit: f.unit },
      ]),
    ),
  defaultFields: [],
  async test(ctx) {
    const data = await call(ctx)
    const found = Object.entries(ctx.options.fields).filter(([, f]) => readPath(data, f.path) !== undefined)
    const total = Object.keys(ctx.options.fields).length
    if (found.length === 0) return { ok: false, message: `Got JSON, but none of the ${total} field paths matched` }
    return { ok: true, message: `Got JSON; ${found.length} of ${total} fields found` }
  },
  async fetchStats(ctx) {
    const data = await call(ctx)
    const fields: Record<string, number | string | null> = {}
    const missing: string[] = []
    for (const [key, f] of Object.entries(ctx.options.fields)) {
      let v: unknown
      try {
        v = readPath(data, f.path)
      } catch (e) {
        if (!(e instanceof JsonPathError)) throw e
      }
      if (v === undefined) missing.push(f.label)
      fields[key] = toFieldValue(v, f.format)
    }
    const all = Object.keys(ctx.options.fields).length
    if (missing.length === all)
      throw new Error(
        `The answer from ${ctx.options.url.replace(/[?#].*$/, '')} has none of the fields (${missing.join(', ')})`,
      )
    return {
      status: 'up',
      fields,
      ...(missing.length ? { detail: `Not in the answer: ${missing.join(', ')}` } : {}),
    }
  },
})
