/**
 * Shared by the *arr apps (Sonarr, Radarr, Prowlarr): the X-Api-Key header, the version check, the queue and root
 * folders. Their APIs are documented at https://sonarr.tv/docs/api/, https://radarr.video/docs/api/ and
 * https://prowlarr.com/docs/api/.
 */
import { secretOption, type Ctx, type SafeFetchInit } from '@portalgoo/core/integration'
import { z } from 'zod'
import { connected, endpoint, getJson } from './lib'

export const arrOptions = z.object({
  url: z.string().url().describe('Address of the app, like http://server.example.home:8989'),
  apiKey: secretOption('API key, from Settings > General in the app'),
})

export type ArrCtx = Ctx<typeof arrOptions, 'apiKey'>

export function arrGet<S extends z.ZodType>(
  ctx: ArrCtx,
  app: string,
  path: string,
  schema: S,
  query?: Record<string, string | number | boolean>,
  init: SafeFetchInit = {},
) {
  return getJson(ctx, app, endpoint(ctx.options.url, path, query), schema, {
    ...init,
    headers: { 'X-Api-Key': ctx.secrets.apiKey },
    credential: 'API key',
  })
}

const status = z.object({ version: z.string(), appName: z.string().optional() })

export async function arrTest(ctx: ArrCtx, app: string, api: 'v1' | 'v3') {
  const s = await arrGet(ctx, app, `api/${api}/system/status`, status)
  return connected(app, s.version)
}

const queueStatus = z.object({ totalCount: z.number() })
export const arrQueued = async (ctx: ArrCtx, app: string) =>
  (await arrGet(ctx, app, 'api/v3/queue/status', queueStatus)).totalCount

const rootFolders = z.array(z.object({ path: z.string(), freeSpace: z.number().nullish() }))
/** Free space on the fullest root folder (the one that runs out first), or null with no root folders. */
export async function arrFreeSpace(ctx: ArrCtx, app: string): Promise<number | null> {
  const folders = await arrGet(ctx, app, 'api/v3/rootfolder', rootFolders)
  const free = folders.map((f) => f.freeSpace).filter((n): n is number => typeof n === 'number')
  return free.length ? Math.min(...free) : null
}
