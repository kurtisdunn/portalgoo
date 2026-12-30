import type { HealthResponse } from '@portalgoo/integrations/health'
import { apiGate, jsonError } from '@/lib/server/hosts'
import { loadedPlugins } from '@/lib/server/integrations'
import { healthWidgetData } from '@/lib/server/status'

const noStore = { 'Cache-Control': 'no-store' }

/**
 * A widget's server data, by its index in dashboard.yaml's `widgets:` (SPEC.md "API"): health cards, worked out from
 * integrations, checks and host snapshots, for the built-in `health` widget and plugin widgets that declare
 * `data: 'health'`. Viewer access.
 */
export async function GET(_req: Request, ctx: RouteContext<'/api/widgets/[index]'>) {
  const { rt, denied } = await apiGate()
  if (denied) return denied
  const { index } = await ctx.params
  const config = rt.config.current.config
  const widget = /^\d{1,3}$/.test(index) ? config?.dashboard.widgets[Number(index)] : undefined
  if (!config || !widget) return jsonError(404, `No widget ${index} in dashboard.yaml.`, noStore)
  const healthData = widget.type === 'health' || loadedPlugins().widgets.get(widget.type)?.data === 'health'
  if (!healthData) return jsonError(404, `Widget ${index} (${widget.type}) has no server data.`, noStore)
  return Response.json((await healthWidgetData(rt, widget)) satisfies HealthResponse, { headers: noStore })
}
