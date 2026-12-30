import { isRange, nowSeconds, querySeries, RANGE_NAMES } from '@portalgoo/db'
import { apiGate, jsonError } from '@/lib/server/hosts'
import { describeInstanceSeries } from '@/lib/server/instance-series'
import { integrationRegistry } from '@/lib/server/integrations'

/**
 * `GET /api/integrations/:id/series?keys=queued,database_sizes.*&range=7d`: an instance's history (SPEC.md "API"),
 * the host series shape plus label, format and aggregate per series. Viewer.
 */
export async function GET(req: Request, ctx: RouteContext<'/api/integrations/[id]/series'>) {
  const { rt, denied } = await apiGate()
  if (denied) return denied
  const { id } = await ctx.params
  const inst = rt.config.current.config?.integrations.find((i) => i.id === id)
  if (!inst) return jsonError(404, `No integration "${id}" in integrations.yaml.`)
  const url = new URL(req.url)
  const range = url.searchParams.get('range') ?? '24h'
  if (!isRange(range)) return jsonError(400, `range must be one of ${RANGE_NAMES.join(', ')}.`)
  const keys = (url.searchParams.get('keys') ?? '')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean)
  if (!keys.length) return jsonError(400, 'Give keys=key1,key2 (globs like database_sizes.* work).')
  if (keys.length > 50 || keys.some((k) => k.length > 200)) return jsonError(400, 'At most 50 keys of 200 characters.')
  const res = await querySeries(rt.conn, { kind: 'instance', id }, keys, range, nowSeconds())
  return Response.json(describeInstanceSeries(integrationRegistry().get(inst.type), res), {
    headers: { 'Cache-Control': 'private, max-age=15' },
  })
}
