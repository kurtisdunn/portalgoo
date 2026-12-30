/**
 * Plex Media Server, through its HTTP API with an X-Plex-Token and JSON answers. Streams and transcodes come from
 * /status/sessions; library counts from each section's total size, cached for five minutes. TV counts shows, music
 * counts albums.
 */
import { defineIntegration, secretOption, type Ctx } from '@portalgoo/core/integration'
import { z } from 'zod'
import { connected, endpoint, getJson, LIBRARY_TTL_MS, sum } from '../src/lib'
import { iconPath } from '../src/icons'

const APP = 'Plex'

const options = z.object({
  url: z.string().url().describe('Address of the server, like http://server.example.home:32400'),
  token: secretOption('X-Plex-Token'),
})

type PlexCtx = Ctx<typeof options, 'token'>

const container = <T extends z.ZodRawShape>(shape: T) => z.object({ MediaContainer: z.object(shape) })

const identity = container({ version: z.string().optional(), machineIdentifier: z.string().optional() })
const sessions = container({
  size: z.number(),
  Metadata: z
    .array(
      z.object({
        Session: z.object({ bandwidth: z.number().optional() }).optional(),
        TranscodeSession: z
          .object({ videoDecision: z.string().optional(), audioDecision: z.string().optional() })
          .optional(),
      }),
    )
    .optional(),
})
const sections = container({
  Directory: z.array(z.object({ key: z.string(), type: z.string(), title: z.string().optional() })).optional(),
})
const total = container({ totalSize: z.number().optional(), size: z.number() })

function get<S extends z.ZodType>(ctx: PlexCtx, path: string, schema: S, query?: Record<string, string | number>) {
  return getJson(ctx, APP, endpoint(ctx.options.url, path, query), schema, {
    headers: { 'X-Plex-Token': ctx.secrets.token },
    credential: 'token',
  })
}

async function count(ctx: PlexCtx, key: string, type?: number): Promise<number> {
  const r = await get(ctx, `library/sections/${encodeURIComponent(key)}/all`, total, {
    'X-Plex-Container-Start': 0,
    'X-Plex-Container-Size': 0,
    ...(type ? { type } : {}),
  })
  return r.MediaContainer.totalSize ?? r.MediaContainer.size
}

export default defineIntegration({
  type: 'plex',
  name: 'Plex',
  icon: iconPath('plex'),
  category: 'media',
  docsUrl: 'https://www.plex.tv',
  options,
  secrets: ['token'],
  fields: {
    streams: { label: 'Streams', format: 'integer', description: 'People watching or listening now' },
    movies: { label: 'Movies', format: 'integer' },
    tv: { label: 'TV', format: 'integer', description: 'TV shows' },
    albums: { label: 'Albums', format: 'integer' },
    transcodes: { label: 'Transcodes', format: 'integer', description: 'Streams being converted on the fly' },
    bandwidth: { label: 'Bandwidth', format: 'bitsPerSecond', description: 'Total bandwidth of the streams' },
  },
  defaultFields: ['streams', 'movies', 'tv', 'albums'],
  history: { streams: { aggregate: 'max' }, transcodes: { aggregate: 'max' } },
  async test(ctx) {
    const r = await get(ctx, 'identity', identity)
    // /identity answers without a token; check the token on a call that needs one.
    await get(ctx, 'library/sections', sections)
    return connected(APP, r.MediaContainer.version)
  },
  async fetchStats(ctx) {
    const library = ctx.cache.getOrSet('library', LIBRARY_TTL_MS, async () => {
      const dirs = (await get(ctx, 'library/sections', sections)).MediaContainer.Directory ?? []
      const of = (type: string, itemType?: number) =>
        Promise.all(dirs.filter((d) => d.type === type).map((d) => count(ctx, d.key, itemType))).then(sum)
      const [movies, tv, albums] = await Promise.all([of('movie'), of('show'), of('artist', 9)])
      return { movies, tv, albums }
    })
    const [s, lib] = await Promise.all([get(ctx, 'status/sessions', sessions), library])
    const items = s.MediaContainer.Metadata ?? []
    const transcodes = items.filter(
      (m) => m.TranscodeSession?.videoDecision === 'transcode' || m.TranscodeSession?.audioDecision === 'transcode',
    ).length
    return {
      status: 'up',
      fields: {
        streams: s.MediaContainer.size,
        transcodes,
        // Plex reports session bandwidth in kbit/s.
        bandwidth: sum(items.map((m) => m.Session?.bandwidth)) * 1000,
        ...lib,
      },
    }
  },
})
