/**
 * Jellyfin, and Emby with `server: emby` (they share an API), with an API key from the dashboard (Jellyfin:
 * Dashboard > API Keys; Emby: Settings > Advanced > API Keys). Streams are sessions playing something now;
 * transcodes are those not playing directly. Library counts are cached for five minutes.
 */
import { defineIntegration, secretOption, type Ctx } from '@portalgoo/core/integration'
import type { PanelRow } from '@portalgoo/core/panel'
import { z } from 'zod'
import { connected, endpoint, getJson, LIBRARY_TTL_MS } from '../src/lib'
import { iconPath } from '../src/icons'

const options = z.object({
  url: z.string().url().describe('Address of the server, like http://jellyfin.example.home:8096'),
  apiKey: secretOption('API key'),
  server: z.enum(['jellyfin', 'emby']).default('jellyfin').describe('Which server this is'),
})
type JellyfinCtx = Ctx<typeof options, 'apiKey'>

const info = z.object({ Version: z.string(), ServerName: z.string().optional() })
const sessions = z.array(
  z.object({
    UserName: z.string().optional(),
    Client: z.string().optional(),
    DeviceName: z.string().optional(),
    NowPlayingItem: z
      .object({ Name: z.string().optional(), SeriesName: z.string().optional(), Type: z.string().optional() })
      .optional(),
    PlayState: z.object({ IsPaused: z.boolean().optional(), PlayMethod: z.string().optional() }).optional(),
    TranscodingInfo: z.object({ IsVideoDirect: z.boolean().optional() }).optional(),
  }),
)
const counts = z.object({
  MovieCount: z.number(),
  SeriesCount: z.number(),
  EpisodeCount: z.number(),
  SongCount: z.number().optional(),
})

const appName = (ctx: JellyfinCtx) => (ctx.options.server === 'emby' ? 'Emby' : 'Jellyfin')

function call<S extends z.ZodType>(ctx: JellyfinCtx, path: string, schema: S, query?: Record<string, string | number>) {
  const emby = ctx.options.server === 'emby'
  return getJson(ctx, appName(ctx), endpoint(ctx.options.url, emby ? `emby/${path}` : path, query), schema, {
    // Jellyfin 10.11 turns the legacy X-Emby-Token header off by default; Emby only knows that one.
    headers: emby ? { 'x-emby-token': ctx.secrets.apiKey } : { authorization: `MediaBrowser Token="${ctx.secrets.apiKey}"` },
    credential: 'API key',
  })
}

const transcoding = (s: z.output<typeof sessions>[number]) =>
  s.PlayState?.PlayMethod === 'Transcode' || s.TranscodingInfo?.IsVideoDirect === false

export default defineIntegration({
  type: 'jellyfin',
  name: 'Jellyfin',
  icon: iconPath('jellyfin'),
  category: 'media',
  docsUrl: 'https://jellyfin.org',
  options,
  secrets: ['apiKey'],
  fields: {
    streams: { label: 'Streams', format: 'integer', description: 'Sessions playing now' },
    transcodes: { label: 'Transcodes', format: 'integer', description: 'Streams being transcoded' },
    movies: { label: 'Movies', format: 'integer' },
    series: { label: 'Series', format: 'integer' },
    episodes: { label: 'Episodes', format: 'integer' },
    songs: { label: 'Songs', format: 'integer' },
  },
  defaultFields: ['streams', 'movies', 'series', 'episodes'],
  history: { streams: { aggregate: 'max' }, transcodes: { aggregate: 'max' } },
  async test(ctx) {
    const i = await call(ctx, 'System/Info', info)
    return connected(appName(ctx), i.Version)
  },
  async fetchStats(ctx) {
    const [list, lib] = await Promise.all([
      call(ctx, 'Sessions', sessions, { activeWithinSeconds: 960 }),
      ctx.cache.getOrSet('counts', LIBRARY_TTL_MS, () => call(ctx, 'Items/Counts', counts)),
    ])
    const playing = list.filter((s) => s.NowPlayingItem)
    const rows: PanelRow[] = playing.map((s) => ({
      cells: [
        s.UserName ?? null,
        s.NowPlayingItem?.SeriesName ? `${s.NowPlayingItem.SeriesName}: ${s.NowPlayingItem.Name}` : (s.NowPlayingItem?.Name ?? null),
        s.DeviceName ?? s.Client ?? null,
        transcoding(s) ? 'Transcoding' : 'Direct',
      ],
      tone: s.PlayState?.IsPaused ? 'muted' : transcoding(s) ? 'warn' : 'ok',
    }))
    return {
      status: 'up',
      fields: {
        streams: playing.length,
        transcodes: playing.filter(transcoding).length,
        movies: lib.MovieCount,
        series: lib.SeriesCount,
        episodes: lib.EpisodeCount,
        songs: lib.SongCount ?? null,
      },
      data: {
        panel: {
          sections: [
            {
              kind: 'table',
              title: 'Playing now',
              summary: playing.length ? `${playing.length} playing` : 'Nothing playing',
              columns: [{ label: 'User' }, { label: 'Title' }, { label: 'Device' }, { label: 'How' }],
              rows,
            },
            { kind: 'chart', title: 'Streams', history: ['streams', 'transcodes'], style: 'line' },
          ],
        },
      },
    }
  },
})
