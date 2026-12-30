import { currentViewer } from '@/lib/server/session'
import { runtime } from '@/lib/server/runtime'
import { tileService } from '@/lib/server/tile-service'

const noStore = { 'Cache-Control': 'no-store' }

/**
 * Current numbers and status for one tile, `<group index>.<tile index>` in dashboard.yaml (SPEC.md "API").
 * Viewer access: anyone when `auth.publicView` is on, else a signed-in user.
 */
export async function GET(_req: Request, ctx: RouteContext<'/api/tiles/[id]'>) {
  const rt = await runtime()
  if (!rt.config.current.config?.settings.auth.publicView && !(await currentViewer()))
    return Response.json({ error: 'Sign in to see the dashboard.' }, { status: 401, headers: noStore })
  const { id } = await ctx.params
  const tile = await (await tileService()).getTile(id)
  if (!tile) return Response.json({ error: `No tile "${id}" in dashboard.yaml.` }, { status: 404, headers: noStore })
  return Response.json(tile, { headers: noStore })
}
