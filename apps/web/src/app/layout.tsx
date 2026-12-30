import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { QueryProvider } from '@/components/query-provider'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { colorSchemeScript } from '@/lib/color-scheme'
import { runtime } from '@/lib/server/runtime'
import { siteCss } from '@/lib/server/theme'
import './globals.css'

/** Every page depends on the live config, the session and the database: nothing is prerendered at build time. */
export const dynamic = 'force-dynamic'

export async function generateMetadata(): Promise<Metadata> {
  const settings = (await runtime()).config.current.config?.settings
  // settings.icon is the favicon and the header mark: a file in the config's assets/ (served by /assets), or a URL.
  const icon = settings?.icon
  const iconSrc = icon ? (icon.startsWith('/') || icon.startsWith('http') ? icon : `/assets/${icon}`) : undefined
  return {
    title: settings?.title ?? 'Portalgoo',
    description: settings?.description,
    robots: { index: false, follow: false },
    icons: iconSrc ? { icon: iconSrc, apple: iconSrc } : undefined,
  }
}

/**
 * Sonner and Vaul add their own <style> element from script at load time. The CSP only lets in style elements that
 * carry the nonce, so style elements appended to <head> by script get this page's nonce. (Markup injected into the
 * page still can't add styles: only script that already runs here can.)
 */
const STYLE_NONCE_SCRIPT = `(()=>{var n=document.currentScript&&document.currentScript.nonce;if(!n)return;var h=document.head,a=h.appendChild;h.appendChild=function(e){if(e&&e.tagName==='STYLE'&&!e.nonce)e.nonce=n;return a.call(this,e)}})()`

export default async function RootLayout({ children }: LayoutProps<'/'>) {
  const rt = await runtime()
  const scheme = rt.config.current.config?.settings.colorScheme ?? 'system'
  // Set by proxy.ts for every page request (the content security policy).
  const nonce = (await headers()).get('x-nonce') ?? undefined
  // The theme is a stylesheet, not an inline <style>, so re-rendering after a theme switch needs no new nonce.
  const { version } = await siteCss()
  return (
    <html lang="en" suppressHydrationWarning className="h-full antialiased">
      <head>
        {/* Portalgoo has its own dark mode; ask Dark Reader-style extensions not to repaint it. */}
        <meta name="darkreader-lock" />
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{ __html: colorSchemeScript(scheme) + ';' + STYLE_NONCE_SCRIPT }}
        />
        <link id="portalgoo-theme" rel="stylesheet" href={`/theme.css?v=${version}`} />
      </head>
      <body className="flex min-h-full flex-col" suppressHydrationWarning>
        <a
          href="#main"
          className="bg-background text-foreground focus-visible:ring-ring sr-only z-50 rounded-md px-3 py-2 text-sm font-medium shadow focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus-visible:ring-2"
        >
          Skip to content
        </a>
        <QueryProvider>
          <TooltipProvider>{children}</TooltipProvider>
        </QueryProvider>
        <Toaster />
      </body>
    </html>
  )
}
