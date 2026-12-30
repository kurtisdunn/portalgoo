/**
 * A fake integration for tests and UI work (import from `@portalgoo/core/testing`). It needs no network unless `url` is
 * set: by default `fetchStats` returns fixed numbers in every format, so tiles, field pickers and the settings form
 * can be built against it.
 *
 * Options: `mode` picks the outcome (`up`, `degraded`, `down`, `throw`, `slow`), `url` makes it call
 * `<url>/stats` with the API key as `X-Api-Key` and read `{ fields }` from the answer.
 */
import { z } from 'zod'
import pino from 'pino'
import {
  createCtx,
  createMemoryCache,
  defineIntegration,
  secretOption,
  type Ctx,
  type IntegrationDefinition,
  type InstanceCache,
  type ResolvedSecrets,
} from '../integration'

export const fakeOptions = z.object({
  url: z.string().url().optional().describe('Optional: call <url>/stats instead of returning fixed numbers'),
  apiKey: secretOption('API key, sent as X-Api-Key'),
  mode: z.enum(['up', 'degraded', 'down', 'throw', 'slow']).default('up').describe('What fetchStats does'),
  slowMs: z.number().int().min(0).default(10_000).describe('How long "slow" waits'),
})

/** The fixed numbers `fetchStats` returns when no `url` is set. */
export const FAKE_FIELDS = {
  wanted: 12,
  queued: 3,
  series: 1834,
  freeSpace: 212_000_000_000,
  download: 1_250_000,
  cpu: 14.2,
  temp: 52,
  uptime: 3 * 86400 + 4 * 3600,
  lastSync: null as number | null,
  version: '4.0.12',
} as const

export const fakeIntegration = defineIntegration({
  type: 'fake',
  name: 'Fake',
  icon: 'flask-conical',
  category: 'other',
  options: fakeOptions,
  secrets: ['apiKey'],
  fields: {
    wanted: { label: 'Wanted', format: 'integer' },
    queued: { label: 'Queued', format: 'integer' },
    series: { label: 'Series', format: 'integer' },
    freeSpace: { label: 'Free', format: 'bytes', description: 'Free space on the media disk' },
    download: { label: 'Download', format: 'bytesPerSecond' },
    cpu: { label: 'CPU', format: 'percent' },
    temp: { label: 'Temp', format: 'celsius' },
    uptime: { label: 'Uptime', format: 'duration' },
    lastSync: { label: 'Last sync', format: 'timestamp' },
    version: { label: 'Version', format: 'text' },
  },
  defaultFields: ['wanted', 'queued', 'series'],
  history: {
    queued: { aggregate: 'max' },
    download: { aggregate: 'avg' },
    disk_by_folder: { aggregate: 'last', perItem: true, label: 'Size by folder', format: 'bytes' },
  },
  async test(ctx) {
    if (ctx.options.mode === 'down' || ctx.options.mode === 'throw')
      return { ok: false, message: 'Fake is set to fail' }
    if (ctx.options.url) {
      const r = await ctx.fetchJson<{ version?: string }>(new URL('stats', withSlash(ctx.options.url)), {
        headers: { 'X-Api-Key': ctx.secrets.apiKey },
      })
      return { ok: true, message: `Connected to Fake ${r.version ?? ''}`.trim(), version: r.version }
    }
    return { ok: true, message: `Connected to Fake ${FAKE_FIELDS.version}`, version: FAKE_FIELDS.version }
  },
  async fetchStats(ctx) {
    const mode = ctx.options.mode
    if (mode === 'throw') throw new Error('Fake was told to throw')
    if (mode === 'slow') await sleep(ctx.options.slowMs, ctx.signal)
    let fields: Record<string, number | string | null> = { ...FAKE_FIELDS }
    if (ctx.options.url) {
      const r = await ctx.fetchJson<{ fields?: Record<string, number | string | null> }>(
        new URL('stats', withSlash(ctx.options.url)),
        { headers: { 'X-Api-Key': ctx.secrets.apiKey } },
      )
      fields = r.fields ?? {}
    }
    return {
      status: mode === 'degraded' ? 'degraded' : mode === 'down' ? 'down' : 'up',
      fields,
      items: { disk_by_folder: { movies: 1.2e12, tv: 8.4e11 } },
      detail: mode === 'degraded' ? '2 indexers failing' : mode === 'down' ? 'Fake reports it is down' : undefined,
      data: { note: 'detail panel data' },
    }
  },
})

const withSlash = (u: string) => (u.endsWith('/') ? u : `${u}/`)

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    const t = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => (clearTimeout(t), reject(signal.reason)), { once: true })
  })
}

export type FakeIntegration = typeof fakeIntegration

/** A silent logger for tests. */
export const silentLogger = () => pino({ level: 'silent' })

/**
 * A Ctx for any integration in tests: options are parsed with the definition's schema (so defaults apply), secrets
 * default to "test-<name>", and the logger is silent. Pass `fetch` to stub the network.
 */
export function createTestCtx<O extends z.ZodObject, S extends string>(
  def: IntegrationDefinition<O, S, string>,
  input: {
    /** Secret options may be left out; they default to `{ secret: 'test_<name>' }`. */
    options?: Partial<z.input<O>>
    secrets?: Partial<ResolvedSecrets<O, S>>
    instanceId?: string
    fetch?: typeof fetch
    cache?: InstanceCache
    signal?: AbortSignal
    timeoutMs?: number
    maxBytes?: number
  } = {},
): Ctx<O, S> {
  const raw: Record<string, unknown> = { ...(input.options as object) }
  // A secret passed as `undefined` stays unset (for optional secrets); any other is filled in.
  const unset = (k: string) =>
    !!input.secrets && k in input.secrets && (input.secrets as Record<string, unknown>)[k] === undefined
  for (const s of def.secrets) if (!unset(s)) raw[s] ??= { secret: `test_${s.toLowerCase()}` }
  const options = def.options.parse(raw) as z.output<O>
  const secrets = Object.fromEntries(
    def.secrets
      .filter((s) => !unset(s))
      .map((s) => [s, (input.secrets as Record<string, string | undefined> | undefined)?.[s] ?? `test-${s}`]),
  ) as ResolvedSecrets<O, S>
  return createCtx({
    instanceId: input.instanceId ?? def.type,
    definition: def,
    options,
    secrets,
    log: silentLogger(),
    cache: input.cache ?? createMemoryCache(),
    signal: input.signal,
    timeoutMs: input.timeoutMs,
    maxBytes: input.maxBytes,
    fetch: input.fetch,
  })
}
