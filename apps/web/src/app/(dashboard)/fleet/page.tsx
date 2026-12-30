import { isRangeName } from '@portalgoo/ui/series'
import { redirect } from 'next/navigation'
import { FleetCompare } from '@/components/hosts/fleet-compare'
import { SiteHeader } from '@/components/site-header'
import { hostViews } from '@/lib/server/hosts'
import { runtime } from '@/lib/server/runtime'
import { currentViewer, requirePage } from '@/lib/server/session'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Compare machines' }

export default async function FleetPage({ searchParams }: PageProps<'/fleet'>) {
  const viewer = await requirePage('view', '/fleet')
  // Like machine views, the comparison follows roles even when the dashboard is public.
  if (!(await currentViewer())) redirect('/login?next=%2Ffleet')
  const rt = await runtime()
  const settings = rt.config.current.config?.settings
  const range = (await searchParams).range
  return (
    <>
      <SiteHeader
        title={settings?.title ?? 'Portalgoo'}
        icon={settings?.icon}
        scheme={settings?.colorScheme ?? 'system'}
        viewer={viewer}
      />
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-screen-2xl flex-1 px-4 pt-6 pb-12 outline-none">
        <FleetCompare initial={await hostViews(rt)} range={isRangeName(range) ? range : '24h'} />
      </main>
    </>
  )
}
