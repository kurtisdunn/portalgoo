import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { MachineView } from '@/components/hosts/machine-view'
import { SiteHeader } from '@/components/site-header'
import { machineProps } from '@/lib/server/machine'
import { runtime } from '@/lib/server/runtime'
import { requirePage } from '@/lib/server/session'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ params }: PageProps<'/hosts/[id]'>) {
  const { id } = await params
  const host = (await runtime()).config.current.config?.hosts.find((h) => h.id === id)
  return { title: host?.name ?? 'Machine' }
}

/** The machine view as its own page: a link, a bookmark, a new tab. */
export default async function MachinePage({ params, searchParams }: PageProps<'/hosts/[id]'>) {
  const { id } = await params
  const viewer = await requirePage('view', `/hosts/${id}`)
  const props = await machineProps(id, (await searchParams).range)
  if (!props) notFound()
  const settings = (await runtime()).config.current.config?.settings
  return (
    <>
      <SiteHeader
        title={settings?.title ?? 'Portalgoo'}
        icon={settings?.icon}
        scheme={settings?.colorScheme ?? 'system'}
        viewer={viewer}
      />
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-screen-xl flex-1 px-4 pt-4 pb-12 outline-none">
        <Link
          href="/"
          className="text-muted-foreground hover:text-foreground mb-3 inline-flex min-h-10 items-center gap-1.5 text-sm"
        >
          <ArrowLeft className="size-4" aria-hidden /> Back to dashboard
        </Link>
        <MachineView {...props} headingLevel="h1" />
      </main>
    </>
  )
}
