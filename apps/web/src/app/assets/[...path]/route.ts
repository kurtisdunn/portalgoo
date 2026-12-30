import { readAsset } from '@/lib/server/assets'
import { runtime } from '@/lib/server/runtime'

/** `GET /assets/<file>`: images from the config folder's assets/ (icons in YAML). Public, like a favicon. */
export async function GET(_req: Request, ctx: RouteContext<'/assets/[...path]'>) {
  const { path } = await ctx.params
  const r = await readAsset((await runtime()).env.configDir, path)
  if (!r.ok) return Response.json({ error: r.error }, { status: r.status, headers: { 'X-Content-Type-Options': 'nosniff' } })
  return new Response(r.body as BodyInit, { headers: r.headers })
}
