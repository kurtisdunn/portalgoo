import { resolvePluginPath } from '@portalgoo/core/plugin'
import { readAssetIn } from '@/lib/server/assets'
import { loadedPlugins } from '@/lib/server/integrations'
import { runtime } from '@/lib/server/runtime'

const notFound = () =>
  Response.json({ error: 'No such plugin file.' }, { status: 404, headers: { 'X-Content-Type-Options': 'nosniff' } })

/**
 * `GET /plugins/<id>/<file>`: images from an enabled plugin's `assets` folder (its art and icons). Same rules
 * as /assets: allow-listed image types, nosniff, and SVG with a policy that runs no script. Plugins that are off
 * serve nothing.
 */
export async function GET(_req: Request, ctx: RouteContext<'/plugins/[id]/[...path]'>) {
  const { id, path } = await ctx.params
  await runtime() // so the plugin list follows the current portalgoo.yaml
  const plugin = loadedPlugins().plugins.find((p) => p.manifest.id === id)
  if (!plugin?.manifest.assets) return notFound()
  let folder: string
  try {
    folder = resolvePluginPath(plugin.root, plugin.manifest.assets)
  } catch {
    return notFound()
  }
  const r = await readAssetIn(folder, path)
  if (!r.ok) return Response.json({ error: r.error }, { status: r.status, headers: { 'X-Content-Type-Options': 'nosniff' } })
  return new Response(r.body as BodyInit, { headers: r.headers })
}
