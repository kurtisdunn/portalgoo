/**
 * Turns an integration's options JSON Schema (the registry's `optionsJsonSchema`) into form fields, and form values
 * back into options. The server re-checks everything with the integration's Zod schema; these checks only catch the
 * obvious before a round trip. Pure code, used on both sides.
 */
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'

type JsonSchema = {
  type?: string | string[]
  format?: string
  enum?: unknown[]
  const?: unknown
  default?: unknown
  description?: string
  title?: string
  minimum?: number
  maximum?: number
  exclusiveMinimum?: number
  exclusiveMaximum?: number
  minLength?: number
  maxLength?: number
  pattern?: string
  properties?: Record<string, JsonSchema>
  required?: string[]
  anyOf?: JsonSchema[]
  oneOf?: JsonSchema[]
  items?: JsonSchema
}

export type FieldKind = 'text' | 'url' | 'number' | 'integer' | 'boolean' | 'enum' | 'secret' | 'structured'

export interface FormField {
  key: string
  label: string
  kind: FieldKind
  required: boolean
  description?: string
  default?: unknown
  options?: string[]
  min?: number
  max?: number
  pattern?: string
}

/** "apiKey" -> "API key", "slowMs" -> "Slow ms", "base_url" -> "Base URL". */
export function labelFor(key: string): string {
  const words = key
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim()
    .toLowerCase()
    .split(/\s+/)
  const upper = new Set(['api', 'url', 'id', 'ip', 'tls', 'ssl', 'http', 'https', 'json', 'tcp', 'dns', 'ms'])
  return words
    .map((w, i) => (upper.has(w) && w !== 'ms' ? w.toUpperCase() : i === 0 ? w[0]!.toUpperCase() + w.slice(1) : w))
    .join(' ')
}

/** Unwraps `anyOf: [X, {type: null}]`, which Zod uses for nullable options. */
function unwrap(s: JsonSchema): JsonSchema {
  const alts = s.anyOf ?? s.oneOf
  if (alts) {
    const real = alts.filter((a) => a.type !== 'null')
    if (real.length === 1)
      return { ...real[0], description: s.description ?? real[0]!.description, default: s.default ?? real[0]!.default }
  }
  return s
}

const MAX_SAFE = Number.MAX_SAFE_INTEGER

export function describeForm(schema: Record<string, unknown>, secrets: readonly string[]): FormField[] {
  const root = schema as JsonSchema
  const required = new Set(root.required ?? [])
  return Object.entries(root.properties ?? {}).map(([key, raw]) => {
    const s = unwrap(raw)
    const base = {
      key,
      label: s.title ?? labelFor(key),
      required: required.has(key) && s.default === undefined,
      description: s.description,
      default: s.default,
    }
    if (secrets.includes(key)) return { ...base, kind: 'secret' as const }
    const type = Array.isArray(s.type) ? s.type.find((t) => t !== 'null') : s.type
    if (s.enum && s.enum.every((v) => typeof v === 'string'))
      return { ...base, kind: 'enum' as const, options: s.enum as string[] }
    if (type === 'boolean') return { ...base, kind: 'boolean' as const }
    if (type === 'integer' || type === 'number') {
      const min = s.minimum ?? (s.exclusiveMinimum !== undefined ? s.exclusiveMinimum : undefined)
      const max = s.maximum ?? s.exclusiveMaximum
      return {
        ...base,
        kind: type as 'integer' | 'number',
        min: min !== undefined && Math.abs(min) < MAX_SAFE ? min : undefined,
        max: max !== undefined && Math.abs(max) < MAX_SAFE ? max : undefined,
      }
    }
    if (type === 'string')
      return { ...base, kind: s.format === 'uri' ? ('url' as const) : ('text' as const), pattern: s.pattern }
    return { ...base, kind: 'structured' as const }
  })
}

/** Form state: everything is a string except booleans. Secrets aren't in here; they travel separately. */
export type FormValues = Record<string, string | boolean>

export function toFormValues(fields: FormField[], options: Record<string, unknown> | undefined): FormValues {
  const out: FormValues = {}
  for (const f of fields) {
    if (f.kind === 'secret') continue
    const v = options?.[f.key] ?? undefined
    if (f.kind === 'boolean') out[f.key] = typeof v === 'boolean' ? v : f.default === true
    else if (f.kind === 'structured') out[f.key] = v === undefined ? '' : stringifyYaml(v).trimEnd()
    else out[f.key] = v === undefined || v === null ? '' : String(v)
  }
  return out
}

export type FieldErrors = Record<string, string>

/**
 * Form values back to options. Empty strings mean "not set" (the schema default applies). Returns field errors for
 * what can be judged here: required, numbers, URLs, YAML.
 */
export function fromFormValues(
  fields: FormField[],
  values: FormValues,
): { options: Record<string, unknown>; errors: FieldErrors } {
  const options: Record<string, unknown> = {}
  const errors: FieldErrors = {}
  for (const f of fields) {
    if (f.kind === 'secret') continue
    const v = values[f.key]
    if (f.kind === 'boolean') {
      if (v === true || (v === false && f.default === true)) options[f.key] = v
      continue
    }
    const text = typeof v === 'string' ? v.trim() : ''
    if (!text) {
      if (f.required) errors[f.key] = `${f.label} is required.`
      continue
    }
    switch (f.kind) {
      case 'number':
      case 'integer': {
        const n = Number(text)
        if (!Number.isFinite(n)) errors[f.key] = 'Enter a number.'
        else if (f.kind === 'integer' && !Number.isInteger(n)) errors[f.key] = 'Enter a whole number.'
        else if (f.min !== undefined && n < f.min) errors[f.key] = `Use ${f.min} or more.`
        else if (f.max !== undefined && n > f.max) errors[f.key] = `Use ${f.max} or less.`
        else options[f.key] = n
        break
      }
      case 'url':
        try {
          new URL(text)
          options[f.key] = text
        } catch {
          errors[f.key] = 'Enter a full address, like http://192.168.1.10:8989.'
        }
        break
      case 'enum':
        if (f.options?.includes(text)) options[f.key] = text
        else errors[f.key] = `Choose one of ${f.options?.join(', ')}.`
        break
      case 'structured':
        try {
          options[f.key] = parseYaml(text)
        } catch (e) {
          errors[f.key] = `That isn't valid YAML: ${(e as Error).message.split('\n')[0]}`
        }
        break
      default:
        if (f.pattern && !new RegExp(f.pattern).test(text)) errors[f.key] = "That doesn't look right for this setting."
        else options[f.key] = text
    }
  }
  return { options, errors }
}

/** A secret's name in the store, made from the instance id and the option: ("my-sonarr", "apiKey") -> "my_sonarr_api_key". */
/**
 * The secret name for an instance's option: "sonarr__api_key". The double underscore separates the instance from the
 * option, so "unifi" + "apiKey" and "unifi-api" + "key" can't share a name (instance ids have no underscores).
 */
export const secretNameFor = (instanceId: string, option: string) =>
  `${instanceId.toLowerCase().replace(/[^a-z0-9]+/g, '_')}__${option
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')}`

/** The bits of a Zod 4 issue the plain-words map reads. */
export interface IssueLike {
  code?: string
  expected?: unknown
  input?: unknown
  origin?: string
  format?: string
  minimum?: number | bigint
  maximum?: number | bigint
  inclusive?: boolean
  values?: unknown[]
  keys?: string[]
}

/**
 * Plain words for Zod's built-in checks, passed as the per-parse error map (`schema.safeParse(v, { error: plainIssue })`).
 * Messages an integration wrote itself win over these, because Zod prefers a schema's own message.
 */
export function plainIssue(iss: IssueLike): string | undefined {
  const n = (v: number | bigint | undefined) => (v === undefined ? '' : String(v))
  switch (iss.code) {
    case 'invalid_type':
      if (iss.input === undefined || iss.input === null) return 'This is required.'
      return (
        ({ string: 'Enter text.', number: 'Enter a number.', int: 'Enter a whole number.', boolean: 'Choose on or off.', array: 'Enter a list.' } as Record<string, string>)[String(iss.expected)] ??
        "That isn't the right kind of value for this setting."
      )
    case 'invalid_format':
      if (iss.format === 'url') return 'Enter a full address, like http://192.168.1.10:8989.'
      if (iss.format === 'email') return 'Enter an email address.'
      return "That doesn't look right for this setting."
    case 'too_small':
      if (iss.origin === 'string') return Number(iss.minimum) <= 1 ? 'This is required.' : `Use at least ${n(iss.minimum)} characters.`
      if (iss.origin === 'array' || iss.origin === 'set') return `Pick at least ${n(iss.minimum)}.`
      return iss.inclusive === false ? `Use more than ${n(iss.minimum)}.` : `Use ${n(iss.minimum)} or more.`
    case 'too_big':
      if (iss.origin === 'string') return `Use at most ${n(iss.maximum)} characters.`
      if (iss.origin === 'array' || iss.origin === 'set') return `Pick at most ${n(iss.maximum)}.`
      return iss.inclusive === false ? `Use less than ${n(iss.maximum)}.` : `Use ${n(iss.maximum)} or less.`
    case 'invalid_value':
      return iss.values?.length ? `Choose one of ${iss.values.map(String).join(', ')}.` : "That value isn't allowed here."
    case 'not_multiple_of':
      return 'Enter a whole number.'
    case 'unrecognized_keys':
      return `Unknown setting${(iss.keys?.length ?? 0) > 1 ? 's' : ''} ${(iss.keys ?? []).map((k) => `"${k}"`).join(', ')}.`
    case 'invalid_union':
      return "That doesn't match any of the allowed forms for this setting."
    default:
      return undefined
  }
}
