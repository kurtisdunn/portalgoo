import { siteCss } from '@/lib/server/theme'

/**
 * The active theme and the uploaded fonts' @font-face rules, as a stylesheet. A file rather than an inline <style>:
 * the CSP's nonce changes with every request, and a theme switch re-renders the root layout, so an inline style
 * would get a nonce the open page doesn't accept. `style-src 'self'` lets this in without one. The layout links it
 * with `?v=<hash of the CSS>`, so a new theme or font is a new URL and the old one can be cached for good.
 */
export async function GET(req: Request) {
  const { css, version } = await siteCss()
  const asked = new URL(req.url).searchParams.get('v')
  return new Response(css, {
    headers: {
      'content-type': 'text/css; charset=utf-8',
      'x-content-type-options': 'nosniff',
      'cache-control': asked === version ? 'public, max-age=31536000, immutable' : 'no-cache',
    },
  })
}
