import { parseDuration } from '@portalgoo/core/config'
import Link from 'next/link'
import { ConfigProblems } from '@/components/config-problems'
import { DashboardView } from '@/components/dashboard/dashboard-view'
import { EditBar } from '@/components/dashboard/edit-bar'
import { WidgetArea } from '@/components/dashboard/widget-area'
import { SiteHeader } from '@/components/site-header'
import { Button } from '@/components/ui/button'
import { hasOverrides } from '@/lib/dashboard-layout'
import { currentLayout } from '@/lib/server/dashboard'
import { pluginProblems } from '@/lib/server/integrations'
import { runtime } from '@/lib/server/runtime'
import { tileService } from '@/lib/server/tile-service'
import type { TileData } from '@/lib/tiles'
import { requirePage } from '@/lib/server/session'
import { readWizard } from '@/app/welcome/actions'
import { ResumeSetupBanner } from '@/app/welcome/resume-banner'

export const dynamic = 'force-dynamic'

/**
 * The dashboard (SPEC.md, "Dashboard UI"): header, widget area, groups grid. The server renders the config and layout;
 * tiles fetch and poll their own numbers. `?edit=1` turns on edit mode for admins.
 */
export default async function DashboardPage({ searchParams }: PageProps<'/'>) {
  const viewer = await requirePage('view', '/')
  const rt = await runtime()
  const { config, problems, writable } = rt.config.current
  const settings = config?.settings
  const params = await searchParams
  const denied = params.denied === 'settings'
  const isAdmin = viewer?.role === 'admin'
  const editing = isAdmin && params.edit === '1'
  const current = await currentLayout()
  const wizard = isAdmin ? await readWizard() : null
  const pollMs = Math.max(5, parseDuration(settings?.polling.tiles ?? '15s')) * 1000
  // First paint with real numbers: whatever the tile cache holds now (no calls to the apps, so slow apps never hold
  // up the page). Tiles with nothing cached load as before.
  const initialTiles: Record<string, TileData> = {}
  if (current) {
    const svc = await tileService()
    const ids = current.layout.flatMap((g) => g.tiles.map((t) => t.id))
    for (const [id, t] of await Promise.all(ids.map(async (id) => [id, await svc.cachedTile(id)] as const)))
      if (t) initialTiles[id] = t
  }
  return (
    <>
      <SiteHeader
        title={settings?.title ?? 'Portalgoo'}
        icon={settings?.icon}
        scheme={settings?.colorScheme ?? 'system'}
        viewer={viewer}
      />
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-screen-2xl flex-1 px-4 pt-6 pb-12 outline-none">
        <h1 className="sr-only">{settings?.title ?? 'Portalgoo'}</h1>
        {denied && <p className="text-muted-foreground mb-4 text-sm">Settings need an admin account.</p>}
        {isAdmin && (
          <ConfigProblems
            problems={[
              ...problems,
              ...pluginProblems().map((m) => ({ file: 'portalgoo.yaml', message: m.replace(/^portalgoo\.yaml: /, '') })),
            ]}
            hasWorkingConfig={!!config}
          />
        )}
        {wizard && !wizard.finished && !editing && <ResumeSetupBanner step={wizard.step} />}
        {editing && current && <EditBar hasChanges={hasOverrides(current.overrides)} writable={writable} />}
        {config && <WidgetArea widgets={config.dashboard.widgets} isAdmin={isAdmin} />}
        {config && config.dashboard.groups.length === 0 && (
          <div className="mx-auto max-w-md py-16 text-center">
            <h2 className="font-heading text-xl font-medium">Nothing on the dashboard yet</h2>
            <p className="text-muted-foreground mt-2 text-sm">
              {isAdmin
                ? 'The setup wizard adds your machines and apps, or imports a Homepage config, a step at a time.'
                : 'An admin needs to add tiles before there is anything to see.'}
            </p>
            {isAdmin && (
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                <Button asChild>
                  <Link href="/welcome">Open the setup wizard</Link>
                </Button>
                <Button asChild variant="outline">
                  <Link href="/settings/integrations">Connect an app</Link>
                </Button>
              </div>
            )}
          </div>
        )}
        {current && current.layout.length > 0 && (
          <DashboardView
            layout={current.layout}
            maxColumns={settings?.maxColumns ?? 4}
            pollMs={pollMs}
            editing={editing}
            initialTiles={initialTiles}
          />
        )}
      </main>
      {config && config.dashboard.footer.length > 0 && (
        <footer className="text-muted-foreground mx-auto flex w-full max-w-screen-2xl flex-wrap gap-x-5 gap-y-2 px-4 pb-8 text-sm">
          {config.dashboard.footer.map((l) => (
            <a key={l.url} href={l.url} className="hover:text-foreground underline-offset-4 hover:underline">
              {l.label}
            </a>
          ))}
        </footer>
      )}
    </>
  )
}
