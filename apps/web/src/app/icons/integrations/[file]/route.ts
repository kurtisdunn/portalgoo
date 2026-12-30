import { integrationIcon } from '@portalgoo/integrations/icons'

/**
 * The built-in integrations' icons (`/icons/integrations/<type>.svg`), bundled with the code. Public like other
 * static assets; served with nosniff and a CSP that stops any script in the SVG (SPEC.md "Security").
 */
export async function GET(_req: Request, ctx: RouteContext<'/icons/integrations/[file]'>) {
  const { file } = await ctx.params
  const m = /^([a-z0-9][a-z0-9-]*)\.svg$/.exec(file)
  const svg = m ? integrationIcon(m[1]!) : undefined
  if (!svg) return new Response('Not found', { status: 404 })
  return new Response(svg, {
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=86400',
    },
  })
}
