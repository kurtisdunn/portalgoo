import { isRange, nowSeconds, querySeries, RANGE_NAMES } from '@portalgoo/db'
import { apiGate, configuredHosts, jsonError } from '@/lib/server/hosts'

/**
 * `GET /api/hosts/:id/series?keys=cpu.percent,disk.*.used&range=24h`: history for the machine view, on a fixed grid
 * (SPEC.md "API", "Which table a chart reads"). Viewer.
 */
export async function GET(req: Request, ctx: RouteContext<'/api/hosts/[id]/series'>) {
  const { rt, denied } = await apiGate()
  if (denied) return denied
  const { id } = await ctx.params
  if (!configuredHosts(rt).some((h) => h.id === id)) return jsonError(404, `No host "${id}" in hosts.yaml.`)
  const url = new URL(req.url)
  const range = url.searchParams.get('range') ?? '24h'
  if (!isRange(range)) return jsonError(400, `range must be one of ${RANGE_NAMES.join(', ')}.`)
  const keys = (url.searchParams.get('keys') ?? '')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean)
  if (!keys.length) return jsonError(400, 'Give keys=key1,key2 (globs like disk.*.used work).')
  if (keys.length > 50 || keys.some((k) => k.length > 200)) return jsonError(400, 'At most 50 keys of 200 characters.')
  const body = await querySeries(rt.conn, { kind: 'host', id }, keys, range, nowSeconds())
  return Response.json(body, { headers: { 'Cache-Control': 'private, max-age=15' } })
}
