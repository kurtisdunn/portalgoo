import type { FieldDef } from '@portalgoo/core/integration'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { discovery } from '@/lib/server/discovery'
import { integrationRegistry } from '@/lib/server/integrations'
import { runtime } from '@/lib/server/runtime'
import { DashboardEditor, type EditorIntegration } from './editor'
import { requirePage } from '@/lib/server/session'
import { SavedIn } from '../page-header'

export const metadata = { title: 'Tiles' }

export default async function DashboardSettingsPage() {
  await requirePage('admin', '/settings/dashboard')
  const rt = await runtime()
  const { config, files, writable } = rt.config.current
  const reg = integrationRegistry()
  const found = await discovery(rt)
  const discovered = [...(found?.discovered.values() ?? [])]
  const integrations: EditorIntegration[] = (config?.integrations ?? []).map((i) => {
    const def = reg.get(i.type)
    return {
      id: i.id,
      name: i.name ?? def?.name ?? i.id,
      typeName: def?.name ?? i.type,
      icon: def?.icon,
      known: !!def,
      fields: def
        ? Object.entries(def.fields as Record<string, FieldDef>).map(([key, f]) => ({
            key,
            label: f.label,
            description: f.description,
          }))
        : [],
      defaultFields: def ? [...(def.defaultFields as string[])] : [],
    }
  })
  return (
    <div>
      {!writable && (
        <Alert className="mb-6">
          <AlertDescription>
            The config folder ({rt.env.configDir}) is read-only, so groups and tiles can only be changed in the
            file. Rearranging still works: it keeps its changes in the database.
          </AlertDescription>
        </Alert>
      )}
      <DashboardEditor
        groups={(config?.dashboard.groups ?? []).map((g) => ({
          name: g.name,
          icon: g.icon,
          tiles: g.tiles.map((t) => ({
            integration: t.integration,
            name: t.name,
            href: t.href,
            icon: t.icon,
            description: t.description,
            fields: t.fields,
            check: t.check,
          })),
        }))}
        integrations={integrations}
        hash={files?.dashboard.hash ?? null}
        writable={writable}
      />
      <section aria-labelledby="discovery" className="mt-10 space-y-2">
        <h2 id="discovery" className="font-heading text-base font-medium">
          Tiles from Docker
        </h2>
        {!config?.settings.discovery ? (
          <p className="text-muted-foreground text-sm">Turned off (<code>discovery: false</code> in portalgoo.yaml).</p>
        ) : discovered.length === 0 && !found?.notes.length ? (
          <p className="text-muted-foreground text-sm">
            None yet. Give a container a few labels (<code>portalgoo.name</code>, <code>portalgoo.group</code>,{' '}
            <code>portalgoo.href</code>, and <code>portalgoo.type</code> for live numbers) and its tile appears on the
            dashboard within a minute.
          </p>
        ) : (
          <>
            <p className="text-muted-foreground text-sm">
              {discovered.length} tile{discovered.length === 1 ? '' : 's'} from container labels:{' '}
              {discovered.map((d) => `${d.container} (${d.host})`).join(', ') || 'none'}. While rearranging, a
              discovered tile&apos;s menu keeps it in the config file.
            </p>
            {found!.notes.length > 0 && (
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {found!.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>
      <SavedIn file="dashboard.yaml">Rearranged order and widths are kept in Portalgoo&apos;s database until you save them to the file.</SavedIn>
    </div>
  )
}
