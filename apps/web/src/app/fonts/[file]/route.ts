import { readFontFile } from '@portalgoo/core/fonts'
import { fontsDir } from '@/lib/server/fonts'

/**
 * Uploaded fonts, public so the login page can use them too. Strict type: only .woff2 names are served, always as
 * font/woff2 with nosniff, so nothing else in the folder can be fetched or run (SPEC.md, Security).
 */
export async function GET(req: Request, { params }: RouteContext<'/fonts/[file]'>) {
  const { file } = await params
  const data = await readFontFile(await fontsDir(), file)
  if (!data) return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } })
  return new Response(new Uint8Array(data), {
    headers: {
      'content-type': 'font/woff2',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'",
      // The @font-face URLs carry ?v=<size and mtime>, so a replaced font is a new URL and a versioned one can be
      // cached for good. Without a version, check every time.
      'cache-control': new URL(req.url).searchParams.has('v') ? 'public, max-age=31536000, immutable' : 'no-cache',
    },
  })
}
