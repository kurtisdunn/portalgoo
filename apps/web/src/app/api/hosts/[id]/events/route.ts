import { isRange, nowSeconds, queryEvents, RANGE_NAMES } from '@portalgoo/db'
import { apiGate, configuredHosts, jsonError } from '@/lib/server/hosts'

/**
 * `GET /api/hosts/:id/events?range=30d[&kind=run]`: power, container, VM, unit, run and state events, newest first.
 * `kind` (repeatable) keeps only those kinds. Viewer.
 */
export async function GET(req: Request, ctx: RouteContext<'/api/hosts/[id]/events'>) {
  const { rt, denied } = await apiGate()
  if (denied) return denied
  const { id } = await ctx.params
  if (!configuredHosts(rt).some((h) => h.id === id)) return jsonError(404, `No host "${id}" in hosts.yaml.`)
  const params = new URL(req.url).searchParams
  const range = params.get('range') ?? '30d'
  if (!isRange(range)) return jsonError(400, `range must be one of ${RANGE_NAMES.join(', ')}.`)
  const kinds = params.getAll('kind').filter((k) => /^[a-z]{1,32}$/.test(k))
  const body = await queryEvents(rt.conn, { kind: 'host', id }, range, nowSeconds(), 500, kinds)
  return Response.json(body, { headers: { 'Cache-Control': 'private, max-age=15' } })
}
