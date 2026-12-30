import { FILE_NAMES, jsonSchemaFor, type FileName } from '@portalgoo/core/config'

/** JSON Schema for editors: /schema/portalgoo.json, hosts.json, integrations.json, dashboard.json. Public, no data. */
export async function GET(_req: Request, ctx: RouteContext<'/schema/[file]'>) {
  const { file } = await ctx.params
  const name = file.replace(/\.json$/, '') as FileName
  if (!FILE_NAMES.includes(name)) return Response.json({ error: 'Unknown schema' }, { status: 404 })
  return Response.json(jsonSchemaFor(name), { headers: { 'cache-control': 'public, max-age=3600' } })
}
