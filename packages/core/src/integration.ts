/**
 * The integration contract (SPEC.md "Integrations").
 *
 * An integration is a module that talks to one kind of app. It declares its options as a Zod object (which drives
 * the settings form and the JSON Schema), which options are secrets, the fields a tile can show, and two functions:
 * `test` for the settings page's Test connection, and `fetchStats` for tiles. Modules get everything through `Ctx`
 * and never read env vars or the database.
 *
 * Instances in integrations.yaml carry common keys (`id`, `type`, `host`, `name`, `history`) plus the integration's
 * own options. Secret options are written as `{ secret: name }` and arrive resolved in `ctx.secrets`.
 */
import { z } from 'zod'
import type { Logger } from 'pino'
import { secretRef, type IntegrationInstance } from './config/schema'
import type { Format } from './format'
import type { ServiceStatus } from './status'

// ---------------------------------------------------------------------------------------------- definitions

export const CATEGORIES = ['media', 'downloads', 'network', 'home', 'dev', 'data', 'system', 'other'] as const
export type Category = (typeof CATEGORIES)[number]

export interface FieldDef {
  /** Short label under the number: "Wanted". */
  label: string
  format: Format
  /** Unit word for `number`, `integer` and `perSecond` formats: "tx" gives "12 tx/s". */
  unit?: string
  /** One line for the field picker. */
  description?: string
}

export type Aggregate = 'avg' | 'min' | 'max' | 'last'

export interface HistoryDef {
  /** How samples inside a poll interval combine, and which rollup value charts read. */
  aggregate: Aggregate
  /**
   * Per item: the values come from `stats.items[key]` (one series per item, "database_sizes.app"), not from a field.
   * Otherwise the key must be one of `fields`.
   */
  perItem?: boolean
  label?: string
  format?: Format
}

/** What `fetchStats` returns. Field values the integration couldn't read are `null` (shown as "–"). */
export interface Stats<F extends string = string> {
  status: Exclude<ServiceStatus, 'asleep' | 'unknown'>
  fields: Partial<Record<F, number | string | null>>
  /** Per-item numbers for `perItem` history and detail panels: `{ database_sizes: { app: 1.2e9, auth: 3e6 } }`. */
  items?: Record<string, Record<string, number>>
  /** Plain words for the tooltip, mostly when degraded or down: "2 indexers failing". */
  detail?: string
  /** Anything a detail panel needs; must be JSON-serialisable and free of secrets (it reaches the browser). */
  data?: unknown
}

export type TestResult = { ok: true; message: string; version?: string } | { ok: false; message: string }

/** The minimal component shape, so core needs no React types. React function components fit it. */
export type ComponentLike<P> = (props: P) => unknown

export interface DetailProps<F extends string = string> {
  instanceId: string
  stats: Stats<F>
}

/** Secret options resolve to strings; optional ones to string | undefined. */
export type ResolvedSecrets<O extends z.ZodObject, S extends string> = {
  [K in S]: undefined extends z.output<O>[K] ? string | undefined : string
}

export interface IntegrationDefinition<
  O extends z.ZodObject = z.ZodObject,
  S extends string = string,
  F extends string = string,
> {
  /** Lower-case slug, unique across built-ins and plugins: "sonarr". */
  type: string
  name: string
  /** Asset path or a known icon name. */
  icon: string
  category: Category
  docsUrl?: string
  /** The instance's own options (not `id`, `type`, `host`, `name`, `history`). Secret options use `secretOption()`. */
  options: O
  /** Which options are secret references. */
  secrets: readonly S[]
  fields: Record<F, FieldDef>
  /**
   * Fields an instance declares in its own options (http-json's `fields:`), added to `fields` for that instance.
   * Read them through `fieldDefsFor(def, options)`, never `def.fields` alone.
   */
  fieldsFor?: (options: z.output<O>) => Record<string, FieldDef>
  /** Up to four. */
  defaultFields: readonly NoInfer<F>[]
  history?: Record<string, HistoryDef>
  /** How long `fetchStats` results may be reused (default 15 s). The tile route's per-instance cache uses it. */
  cacheTtlMs?: number
  test(ctx: Ctx<O, S>): Promise<TestResult>
  fetchStats(ctx: Ctx<O, S>): Promise<Stats<F>>
  /** Optional richer panel when a tile is opened. Runs in the browser; gets only `stats`. */
  detail?: ComponentLike<DetailProps<F>>
}

/** Any definition, for registries and lists. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyIntegration = IntegrationDefinition<any, any, any>

/** An integration's fields plus any the instance declares (`fieldsFor`). A throwing `fieldsFor` adds nothing. */
export function fieldDefsFor(def: AnyIntegration, options: Record<string, unknown>): Record<string, FieldDef> {
  if (typeof def.fieldsFor !== 'function') return def.fields
  try {
    return { ...def.fields, ...def.fieldsFor(options) }
  } catch {
    return def.fields
  }
}

/** A secret option in an integration's schema: `apiKey: secretOption('API key')`. */
export const secretOption = (description?: string) => (description ? secretRef.describe(description) : secretRef)

/** Keys every instance has, handled by Portalgoo rather than the integration. */
export const COMMON_KEYS = ['id', 'type', 'host', 'name', 'history'] as const

const TYPE = /^[a-z0-9][a-z0-9-]*$/

export class IntegrationDefinitionError extends Error {}

/**
 * Declares an integration and checks it once at import time: the type is a slug, secrets are options, defaultFields
 * are at most four known fields, and history keys are fields unless `perItem`.
 */
export function defineIntegration<
  O extends z.ZodObject,
  const S extends keyof z.output<O> & string,
  const F extends string,
>(def: IntegrationDefinition<O, S, F>): IntegrationDefinition<O, S, F> {
  const fail = (msg: string) => {
    throw new IntegrationDefinitionError(`Integration "${def.type}": ${msg}`)
  }
  if (!TYPE.test(def.type)) fail('type must be lower-case letters, digits and dashes')
  if (!CATEGORIES.includes(def.category)) fail(`unknown category "${def.category}"`)
  const shape = def.options.shape as Record<string, unknown>
  for (const k of COMMON_KEYS) if (k in shape) fail(`option "${k}" is reserved for every instance`)
  for (const s of def.secrets) if (!(s in shape)) fail(`secret "${s}" isn't one of its options`)
  if (def.defaultFields.length > 4) fail('defaultFields has more than four fields')
  for (const f of def.defaultFields) if (!(f in def.fields)) fail(`default field "${f}" isn't in fields`)
  for (const [k, h] of Object.entries(def.history ?? {}))
    if (!h.perItem && !(k in def.fields)) fail(`history "${k}" isn't a field (mark it perItem if it comes from items)`)
  return def
}

// ---------------------------------------------------------------------------------------------- instances

export type ParsedInstance =
  | {
      ok: true
      definition: AnyIntegration
      id: string
      host?: string
      name: string
      /** History keys to keep for this instance: the instance's `history:` list, else every key the integration declares. */
      history: string[]
      options: Record<string, unknown>
      /** Secret names by option: `{ apiKey: 'sonarr_api_key' }`. Resolve them before building a Ctx. */
      secretNames: Record<string, string>
    }
  | { ok: false; id: string; problems: string[] }

function issuesToWords(err: z.ZodError): string[] {
  return err.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message))
}

// ---------------------------------------------------------------------------------------------- registry

export interface IntegrationRegistry {
  register(def: AnyIntegration): void
  get(type: string): AnyIntegration | undefined
  /** Throws a plain-words error for an unknown type. */
  require(type: string): AnyIntegration
  has(type: string): boolean
  /** Sorted by name. */
  list(): AnyIntegration[]
  /** Checks one instance from integrations.yaml against its integration's options. */
  parseInstance(instance: IntegrationInstance): ParsedInstance
  /** JSON Schema for one type's options (the settings form, editor autocomplete). */
  optionsJsonSchema(type: string): Record<string, unknown>
}

export function createRegistry(defs: Iterable<AnyIntegration> = []): IntegrationRegistry {
  const byType = new Map<string, AnyIntegration>()
  const reg: IntegrationRegistry = {
    register(def) {
      if (byType.has(def.type)) throw new IntegrationDefinitionError(`Integration type "${def.type}" is defined twice`)
      byType.set(def.type, def)
    },
    get: (type) => byType.get(type),
    has: (type) => byType.has(type),
    require(type) {
      const d = byType.get(type)
      if (!d)
        throw new Error(`Unknown integration type "${type}". Check the spelling, or turn on the plugin that adds it.`)
      return d
    },
    list: () => [...byType.values()].sort((a, b) => a.name.localeCompare(b.name)),
    parseInstance(instance) {
      const def = byType.get(instance.type)
      if (!def) return { ok: false, id: instance.id, problems: [`Unknown integration type "${instance.type}"`] }
      const {
        id,
        type: _type,
        host,
        name,
        history,
        ...rest
      } = instance as Record<string, unknown> & IntegrationInstance
      const r = def.options.safeParse(rest)
      const problems = r.success ? [] : issuesToWords(r.error)
      const declared = Object.keys(def.history ?? {})
      let keep = declared
      if (history !== undefined) {
        if (!Array.isArray(history) || history.some((h) => typeof h !== 'string'))
          problems.push('history: use a list of names')
        else {
          for (const h of history as string[])
            if (!declared.includes(h))
              problems.push(`history: "${h}" isn't kept by ${def.name}. Choose from ${declared.join(', ') || '(none)'}`)
          keep = history as string[]
        }
      }
      if (problems.length) return { ok: false, id, problems }
      const options = r.data as Record<string, unknown>
      const secretNames: Record<string, string> = {}
      for (const s of def.secrets as string[]) {
        const ref = options[s] as { secret: string } | undefined
        if (ref) secretNames[s] = ref.secret
      }
      return {
        ok: true,
        definition: def,
        id,
        host,
        name: typeof name === 'string' ? name : def.name,
        history: keep,
        options,
        secretNames,
      }
    },
    optionsJsonSchema(type) {
      return z.toJSONSchema(reg.require(type).options, { io: 'input', unrepresentable: 'any' }) as Record<
        string,
        unknown
      >
    },
  }
  for (const d of defs) reg.register(d)
  return reg
}

// ---------------------------------------------------------------------------------------------- Ctx

export interface InstanceCache {
  get<T>(key: string): T | undefined
  set<T>(key: string, value: T, ttlMs: number): void
  delete(key: string): void
  /** Returns the cached value, or runs `fn` once (concurrent callers share the same promise) and caches it. */
  getOrSet<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T>
}

export interface Ctx<O extends z.ZodObject = z.ZodObject, S extends string = string> {
  instanceId: string
  /** Parsed options. Secret options still hold `{ secret }` references here; use `secrets`. */
  options: z.output<O>
  secrets: ResolvedSecrets<O, S>
  fetch: SafeFetch
  /** `fetch` that throws `FetchError` on a non-2xx answer and parses JSON. */
  fetchJson: <T = unknown>(url: string | URL, init?: SafeFetchInit) => Promise<T>
  /** Scoped to the instance (`{ integration, instance }`). Log state changes, not states. */
  log: Logger
  /** Per-instance, survives between calls. */
  cache: InstanceCache
  /** Aborted when the caller gives up (request closed, worker stopping). The fetch helper honours it. */
  signal: AbortSignal
}

export function createMemoryCache(now: () => number = Date.now): InstanceCache {
  const values = new Map<string, { value: unknown; until: number }>()
  const inflight = new Map<string, Promise<unknown>>()
  const cache: InstanceCache = {
    get<T>(key: string) {
      const e = values.get(key)
      if (!e) return undefined
      if (e.until <= now()) {
        values.delete(key)
        return undefined
      }
      return e.value as T
    },
    set(key, value, ttlMs) {
      values.set(key, { value, until: now() + ttlMs })
    },
    delete(key) {
      values.delete(key)
    },
    async getOrSet<T>(key: string, ttlMs: number, fn: () => Promise<T>) {
      const hit = cache.get<T>(key)
      if (hit !== undefined) return hit
      const running = inflight.get(key)
      if (running) return running as Promise<T>
      const p = fn()
        .then((v) => {
          cache.set(key, v, ttlMs)
          return v
        })
        .finally(() => inflight.delete(key))
      inflight.set(key, p)
      return p
    },
  }
  return cache
}

// ---------------------------------------------------------------------------------------------- safe fetch

export const DEFAULT_TIMEOUT_MS = 8_000
export const DEFAULT_MAX_BYTES = 2_000_000
export const MAX_REDIRECTS = 5

export interface SafeFetchInit extends Omit<RequestInit, 'redirect' | 'signal' | 'dispatcher'> {
  timeoutMs?: number
  maxBytes?: number
  signal?: AbortSignal
  /**
   * An undici dispatcher: an `Agent` for a unix socket, or one with `rejectUnauthorized: false` for apps with
   * self-signed certificates, only behind an explicit `verifyTls: false` option the user sets. Pass undici's own
   * `fetch` with it: the one built into Node only takes an `Agent` from the undici version inside that Node.
   */
  dispatcher?: unknown
  /** The fetch that goes with `dispatcher`. A fetch given to `createSafeFetch` (tests) still wins. */
  fetch?: typeof fetch
}

/** A response whose body has already been read (within the size limit). */
export interface SafeResponse {
  status: number
  ok: boolean
  headers: Headers
  /** The final URL after same-host redirects. */
  url: string
  text(): string
  json<T = unknown>(): T
  bytes(): Uint8Array
}

export type SafeFetch = (url: string | URL, init?: SafeFetchInit) => Promise<SafeResponse>

export type FetchErrorKind = 'timeout' | 'too-large' | 'redirect' | 'network' | 'http' | 'parse' | 'aborted'

/** Errors with a message fit for a tile's tooltip: "No answer from http://127.0.0.1:8989 after 8 s". */
export class FetchError extends Error {
  constructor(
    readonly kind: FetchErrorKind,
    message: string,
    readonly url: string,
    readonly status?: number,
  ) {
    super(message)
    this.name = 'FetchError'
  }
}

/** URL without credentials, query or fragment: safe for messages and logs. */
export function displayUrl(u: string | URL): string {
  try {
    const x = new URL(u)
    return `${x.protocol}//${x.host}${x.pathname === '/' ? '' : x.pathname}`
  } catch {
    return String(u)
  }
}

export interface SafeFetchOptions {
  timeoutMs?: number
  maxBytes?: number
  signal?: AbortSignal
  /** The underlying fetch (tests). Default: global fetch. */
  fetch?: typeof fetch
}

/**
 * A fetch for user-provided URLs (SPEC.md "Security"): a timeout (default 8 s) covering the whole exchange, a
 * response size limit (default 2 MB, checked while reading), and redirects followed only to the same hostname
 * (http to https on the same name is fine), at most five. No private-range filter: reaching private services is
 * the point. Non-2xx answers are returned, not thrown; `fetchJson` throws on them.
 */
export function createSafeFetch(defaults: SafeFetchOptions = {}): SafeFetch {
  return async (input, init = {}) => {
    const {
      timeoutMs = defaults.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      maxBytes = defaults.maxBytes ?? DEFAULT_MAX_BYTES,
      signal,
      fetch: own,
      ...rest
    } = init
    const base = defaults.fetch ?? own ?? fetch
    let url = new URL(input)
    const origin = url
    const shown = displayUrl(origin)
    const timeout = AbortSignal.timeout(timeoutMs)
    const signals = [timeout, defaults.signal, signal].filter((s): s is AbortSignal => !!s)
    const combined = AbortSignal.any(signals)
    const secs = Math.round(timeoutMs / 100) / 10
    const failed = (e: unknown): never => {
      if (e instanceof FetchError) throw e
      if (timeout.aborted) throw new FetchError('timeout', `No answer from ${shown} after ${secs} s`, shown)
      if (combined.aborted) throw new FetchError('aborted', `Request to ${shown} was cancelled`, shown)
      const cause = (e as { cause?: { code?: string; message?: string } })?.cause
      const why = cause?.code ?? cause?.message ?? (e as Error)?.message ?? 'unknown error'
      throw new FetchError('network', `Couldn't reach ${shown} (${why})`, shown)
    }

    let method = (rest.method ?? 'GET').toUpperCase()
    let body = rest.body
    try {
      for (let hop = 0; ; hop++) {
        const res = await base(url, { ...rest, method, body, redirect: 'manual', signal: combined } as RequestInit)
        if (res.status >= 300 && res.status < 400 && res.headers.has('location')) {
          await res.body?.cancel().catch(() => {})
          if (hop >= MAX_REDIRECTS)
            throw new FetchError('redirect', `Too many redirects from ${shown}`, shown, res.status)
          const next = new URL(res.headers.get('location')!, url)
          if (next.hostname !== origin.hostname)
            throw new FetchError(
              'redirect',
              `${shown} redirected to another host (${next.hostname}); not followed`,
              shown,
              res.status,
            )
          if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
            method = 'GET'
            body = undefined
          }
          url = next
          continue
        }
        const bytes = await readLimited(res, maxBytes, shown)
        let text: string | undefined
        const asText = () => (text ??= new TextDecoder().decode(bytes))
        return {
          status: res.status,
          ok: res.ok,
          headers: res.headers,
          url: url.toString(),
          text: asText,
          bytes: () => bytes,
          json<T>() {
            try {
              return JSON.parse(asText()) as T
            } catch {
              throw new FetchError('parse', `${shown} didn't answer with JSON`, shown, res.status)
            }
          },
        }
      }
    } catch (e) {
      return failed(e)
    }
  }
}

async function readLimited(res: Response, maxBytes: number, shown: string): Promise<Uint8Array> {
  const tooLarge = () =>
    new FetchError(
      'too-large',
      `The answer from ${shown} is over ${Math.round(maxBytes / 100_000) / 10} MB`,
      shown,
      res.status,
    )
  const declared = Number(res.headers.get('content-length'))
  if (declared > maxBytes) {
    await res.body?.cancel().catch(() => {})
    throw tooLarge()
  }
  if (!res.body) return new Uint8Array()
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => {})
      throw tooLarge()
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.byteLength
  }
  return out
}

/** Wraps a SafeFetch into `fetchJson`: throws on non-2xx ("HTTP 401 from ...: check the API key" is the caller's job). */
export function jsonFetcher(f: SafeFetch) {
  return async <T = unknown>(url: string | URL, init: SafeFetchInit = {}): Promise<T> => {
    const headers = new Headers(init.headers)
    if (!headers.has('accept')) headers.set('accept', 'application/json')
    const res = await f(url, { ...init, headers })
    if (!res.ok) {
      const shown = displayUrl(res.url)
      throw new FetchError('http', `HTTP ${res.status} from ${shown}`, shown, res.status)
    }
    return res.json<T>()
  }
}

export interface CreateCtxInput<O extends z.ZodObject, S extends string> {
  instanceId: string
  definition: IntegrationDefinition<O, S, string>
  options: z.output<O>
  secrets: ResolvedSecrets<O, S>
  log: Logger
  cache?: InstanceCache
  signal?: AbortSignal
  timeoutMs?: number
  maxBytes?: number
  /** Underlying fetch (tests). */
  fetch?: typeof fetch
}

/** Builds the Ctx for one call. The caller resolves secrets (env first, then the store) and keeps the cache per instance. */
export function createCtx<O extends z.ZodObject, S extends string>(input: CreateCtxInput<O, S>): Ctx<O, S> {
  const signal = input.signal ?? new AbortController().signal
  const f = createSafeFetch({ timeoutMs: input.timeoutMs, maxBytes: input.maxBytes, signal, fetch: input.fetch })
  return {
    instanceId: input.instanceId,
    options: input.options,
    secrets: input.secrets,
    fetch: f,
    fetchJson: jsonFetcher(f),
    log: input.log.child({ integration: input.definition.type, instance: input.instanceId }),
    cache: input.cache ?? createMemoryCache(),
    signal,
  }
}

/** Error text for a tooltip, never a stack. */
export const errorMessage = (e: unknown): string =>
  e instanceof Error ? e.message : typeof e === 'string' ? e : 'Unknown error'

/**
 * Runs `fetchStats` and never throws: a throw or timeout becomes `{ status: 'down', detail: <reason> }`, as the tile
 * shows it (SPEC.md "Status from integrations").
 */
export async function safeFetchStats<O extends z.ZodObject, S extends string, F extends string>(
  def: IntegrationDefinition<O, S, F>,
  ctx: Ctx<O, S>,
): Promise<Stats<F>> {
  try {
    return await def.fetchStats(ctx)
  } catch (e) {
    return { status: 'down', fields: {}, detail: errorMessage(e) }
  }
}

/** Runs `test` and never throws. */
export async function safeTest<O extends z.ZodObject, S extends string>(
  def: IntegrationDefinition<O, S, string>,
  ctx: Ctx<O, S>,
): Promise<TestResult> {
  try {
    return await def.test(ctx)
  } catch (e) {
    return { ok: false, message: errorMessage(e) }
  }
}
