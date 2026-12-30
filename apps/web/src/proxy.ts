import { NextResponse, type NextRequest } from 'next/server'
import { GOOGLE_CSS, GOOGLE_FILES } from '@portalgoo/core/fonts/google'

/**
 * Content security policy with a fresh nonce per request (SPEC.md, Security). Next reads the nonce from the request's
 * CSP header and puts it on its own scripts; the root layout reads `x-nonce` for the colour-scheme script and the
 * theme `<style>`.
 *
 * - Scripts: only those carrying the nonce, plus what they load ('strict-dynamic'). No 'unsafe-inline'. Development
 *   adds 'unsafe-eval', which React needs for its error overlay.
 * - Style elements: the nonce. Style attributes (`style="..."`, used by Radix and the sidebar) are allowed through
 *   style-src-attr, since they can't run code.
 * - Images from Portalgoo and data: URLs. Fonts from Portalgoo and Google Fonts (the stylesheet from fonts.googleapis.com,
 *   the files from fonts.gstatic.com), for theme fonts that aren't uploaded. Everything else only from Portalgoo itself.
 */
export function contentSecurityPolicy(nonce: string, opts: { dev: boolean; https: boolean }): string {
  return [
    `default-src 'self'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${opts.dev ? ` 'unsafe-eval'` : ''}`,
    // Development only: Turbopack's dev server injects CSS as <style> elements without a nonce, so dev allows inline
    // styles (with no nonce in the list, since a nonce would make browsers ignore 'unsafe-inline'). Production builds
    // load CSS as files and keep the nonce-only rule.
    opts.dev ? `style-src 'self' ${GOOGLE_CSS} 'unsafe-inline'` : `style-src 'self' ${GOOGLE_CSS} 'nonce-${nonce}'`,
    `style-src-attr 'unsafe-inline'`,
    `img-src 'self' data: blob:`,
    `font-src 'self' ${GOOGLE_FILES}`,
    `connect-src 'self'`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `frame-ancestors 'self'`,
    ...(opts.https ? ['upgrade-insecure-requests'] : []),
  ].join('; ')
}

export function proxy(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID())
  const https =
    request.nextUrl.protocol === 'https:' || request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() === 'https'
  const csp = contentSecurityPolicy(nonce, { dev: process.env.NODE_ENV === 'development', https })
  const headers = new Headers(request.headers)
  headers.set('x-nonce', nonce)
  headers.set('content-security-policy', csp)
  const response = NextResponse.next({ request: { headers } })
  response.headers.set('content-security-policy', csp)
  return response
}

export const config = {
  matcher: [
    {
      // Pages only: not API routes, built assets, fonts, icons, user and plugin assets, the theme or the JSON schemas.
      // Those routes set their own headers (SVGs get a strict CSP of their own).
      source: '/((?!api/|_next/static|_next/image|fonts/|icons/|assets/|plugins/|theme.css|schema/|favicon.ico).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
}
