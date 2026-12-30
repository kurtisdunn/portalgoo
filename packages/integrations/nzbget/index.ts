/**
 * NZBGet, through its JSON-RPC API (https://nzbget.com/documentation/api/) with HTTP basic auth. Sizes come from the
 * Hi/Lo 32-bit pairs, which are exact where the MB fields are rounded.
 */
import { defineIntegration, secretOption, type Ctx } from '@portalgoo/core/integration'
import { z } from 'zod'
import { endpoint, getJson, shape } from '../src/lib'
import { iconPath } from '../src/icons'

const APP = 'NZBGet'

const options = z.object({
  url: z.string().url().describe('Address of NZBGet, like http://server.example.home:6789'),
  username: secretOption('ControlUsername from NZBGet settings').optional(),
  password: secretOption('ControlPassword from NZBGet settings').optional(),
})
type NzbCtx = Ctx<typeof options, 'username' | 'password'>

const rpcAnswer = z.union([
  z.object({ result: z.unknown().refine((v) => v !== undefined, 'result is missing') }),
  z.object({ error: z.object({ message: z.string().optional() }).passthrough() }),
])

const status = z.object({
  DownloadRate: z.number(),
  RemainingSizeLo: z.number(),
  RemainingSizeHi: z.number(),
  DownloadedSizeLo: z.number(),
  DownloadedSizeHi: z.number(),
  FreeDiskSpaceLo: z.number().optional(),
  FreeDiskSpaceHi: z.number().optional(),
  DownloadPaused: z.boolean().optional(),
  ServerStandBy: z.boolean().optional(),
})

const big = (hi: number | undefined, lo: number | undefined) =>
  hi === undefined || lo === undefined ? null : hi * 2 ** 32 + lo

async function call<S extends z.ZodType>(ctx: NzbCtx, method: string, result: S): Promise<z.output<S>> {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (ctx.secrets.username)
    headers.authorization = `Basic ${Buffer.from(`${ctx.secrets.username}:${ctx.secrets.password ?? ''}`).toString('base64')}`
  const url = endpoint(ctx.options.url, 'jsonrpc')
  const r = await getJson(ctx, APP, url, rpcAnswer, {
    method: 'POST',
    headers,
    body: JSON.stringify({ version: '1.1', method, params: [], id: 1 }),
    credential: 'username or password',
  })
  if ('error' in r) throw new Error(`${APP} answered ${method} with an error: ${r.error.message ?? 'no message'}`)
  return shape(result, r.result, APP, url)
}

export default defineIntegration({
  type: 'nzbget',
  name: 'NZBGet',
  icon: iconPath('nzbget'),
  category: 'downloads',
  docsUrl: 'https://nzbget.com',
  options,
  secrets: ['username', 'password'],
  fields: {
    rate: { label: 'Rate', format: 'bytesPerSecond', description: 'Download speed' },
    remaining: { label: 'Remaining', format: 'bytes', description: 'Left to download in the queue' },
    downloaded: { label: 'Downloaded', format: 'bytes', description: 'Downloaded since NZBGet started' },
    paused: { label: 'Paused', format: 'text' },
    free_space: { label: 'Free', format: 'bytes', description: 'Free space in the destination folder' },
  },
  defaultFields: ['rate', 'remaining', 'downloaded'],
  history: { rate: { aggregate: 'avg' } },
  async test(ctx) {
    const v = await call(ctx, 'version', z.string())
    return { ok: true, message: `Connected to NZBGet ${v}`, version: v }
  },
  async fetchStats(ctx) {
    const s = await call(ctx, 'status', status)
    return {
      status: 'up',
      fields: {
        rate: s.DownloadRate,
        remaining: big(s.RemainingSizeHi, s.RemainingSizeLo),
        downloaded: big(s.DownloadedSizeHi, s.DownloadedSizeLo),
        paused: s.DownloadPaused ? 'Yes' : 'No',
        free_space: big(s.FreeDiskSpaceHi, s.FreeDiskSpaceLo),
      },
    }
  },
})
