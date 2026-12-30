import { ChevronRight } from 'lucide-react'
import Link from 'next/link'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { ConfigIcon } from '@/components/icon'
import { integrationRegistry } from '@/lib/server/integrations'
import { runtime } from '@/lib/server/runtime'
import { AddIntegrationPicker } from './picker'
import { PageHeader, SavedIn } from '../page-header'
import { requirePage } from '@/lib/server/session'

export const metadata = { title: 'Apps' }

export default async function IntegrationsSettingsPage() {
  await requirePage('admin', '/settings/integrations')
  const rt = await runtime()
  const { config, writable } = rt.config.current
  const reg = integrationRegistry()
  const instances = (config?.integrations ?? []).map((inst) => {
    const def = reg.get(inst.type)
    const parsed = reg.parseInstance(inst)
    const tiles = (config?.dashboard.groups ?? []).reduce(
      (n, g) => n + g.tiles.filter((t) => t.integration === inst.id).length,
      0,
    )
    return { inst, def, parsed, tiles }
  })
  // Apps waiting for a key or password: the most common reason a new tile shows nothing.
  const missing = new Map<string, string[]>()
  for (const { inst, parsed } of instances)
    if (parsed.ok)
      for (const name of Object.values(parsed.secretNames))
        if ((await rt.secrets.get(name).catch(() => null)) == null)
          missing.set(inst.id, [...(missing.get(inst.id) ?? []), name])
  const types = reg.list().map((d) => ({ type: d.type, name: d.name, icon: d.icon, category: d.category }))
  return (
    <div>
      <PageHeader title="Apps" action={writable && <AddIntegrationPicker types={types} />}>
        The apps Portalgoo keeps an eye on, like Plex or your router. Each one can put live numbers on a tile and join the
        health check.
      </PageHeader>
      {!writable && (
        <Alert className="mb-6">
          <AlertDescription>
            The config folder ({rt.env.configDir}) is read-only, so apps can only be changed in the files.
          </AlertDescription>
        </Alert>
      )}
      {instances.length === 0 ? (
        <div className="rounded-xl border border-dashed p-8 text-center">
          <p className="font-medium">No apps connected yet</p>
          <p className="text-muted-foreground mt-1 text-sm">Add one to see its numbers on the dashboard.</p>
        </div>
      ) : (
        <ul className="divide-y overflow-hidden rounded-xl border">
          {instances.map(({ inst, def, parsed, tiles }) => {
            const name = inst.name ?? def?.name ?? inst.id
            const needsKey = missing.get(inst.id)
            const state = !def
              ? { word: 'Not in this build', tone: 'text-muted-foreground' }
              : !parsed.ok
                ? { word: 'Needs a look', tone: 'text-destructive' }
                : needsKey
                  ? { word: 'Needs its key', tone: 'text-status-warn' }
                  : { word: 'Set up', tone: 'text-muted-foreground' }
            const row = (
              <>
                <span className="bg-muted flex size-9 shrink-0 items-center justify-center rounded-lg">
                  <ConfigIcon name={def?.icon} fallback={name} className="size-4.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{name}</p>
                  <p className="text-muted-foreground truncate text-xs">
                    {[
                      inst.name && def?.name !== inst.name ? def?.name : null,
                      inst.host ? `on ${inst.host}` : null,
                      tiles ? `${tiles} tile${tiles > 1 ? 's' : ''}` : 'not on the dashboard',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  {!parsed.ok && def && (
                    <p className="text-destructive mt-1 text-xs">{parsed.problems.join('; ')}</p>
                  )}
                </div>
                <span className={`shrink-0 text-xs ${state.tone}`}>{state.word}</span>
                {def && <ChevronRight className="text-muted-foreground size-4 shrink-0" aria-hidden />}
              </>
            )
            return (
              <li key={inst.id}>
                {def ? (
                  <Link
                    href={`/settings/integrations/${inst.id}`}
                    aria-label={`${name}: ${state.word}. ${writable ? 'Edit' : 'View'}`}
                    className="hover:bg-accent/50 focus-visible:ring-ring flex min-h-16 items-center gap-3 px-4 py-3 transition-colors focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset"
                  >
                    {row}
                  </Link>
                ) : (
                  <div className="flex min-h-16 items-center gap-3 px-4 py-3" title="Edit it in the config file">
                    {row}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      <SavedIn file="integrations.yaml">Keys and passwords are kept encrypted in Portalgoo&apos;s database instead.</SavedIn>
    </div>
  )
}
