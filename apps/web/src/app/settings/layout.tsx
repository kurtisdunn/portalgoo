import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { SiteHeader } from '@/components/site-header'
import { runtime } from '@/lib/server/runtime'
import { requirePage } from '@/lib/server/session'
import { SettingsNav } from './settings-nav'

export const dynamic = 'force-dynamic'

export default async function SettingsLayout({ children }: LayoutProps<'/settings'>) {
  const viewer = await requirePage('admin', '/settings/theme')
  const settings = (await runtime()).config.current.config?.settings
  return (
    <>
      <SiteHeader title={settings?.title ?? 'Portalgoo'} scheme={settings?.colorScheme ?? 'system'} viewer={viewer} />
      <div className="mx-auto flex w-full max-w-screen-xl flex-1 flex-col gap-6 px-4 py-6 md:flex-row md:gap-10 md:px-6 md:py-8">
        <nav aria-label="Settings" className="flex flex-col gap-3 md:w-56 md:shrink-0 md:gap-6">
          <Link
            href="/"
            className="text-muted-foreground hover:text-foreground inline-flex min-h-11 items-center gap-2 self-start px-0 text-sm transition-colors md:min-h-9 md:px-3"
          >
            <ArrowLeft className="size-4" aria-hidden /> Back to dashboard
          </Link>
          <SettingsNav />
        </nav>
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 outline-none">
          {children}
        </main>
      </div>
    </>
  )
}
