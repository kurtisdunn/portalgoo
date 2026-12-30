import { randomBytes } from 'node:crypto'
import { listThemes } from '@portalgoo/core/theme'
import { integrationRegistry } from '@/lib/server/integrations'
import { runtime } from '@/lib/server/runtime'
import { requirePage } from '@/lib/server/session'
import { readWizard } from './actions'
import { Wizard } from './wizard'

export const metadata = { title: 'Set up Portalgoo' }

/**
 * The setup wizard (SPEC.md "Setup wizard"): after the first admin account, a guided run through the basics, an
 * import from Homepage, machines, apps, the health row and alerts. Every step is skippable and writes the same YAML
 * the settings pages do; it can be reopened any time at /welcome.
 */
export default async function WelcomePage({ searchParams }: PageProps<'/welcome'>) {
  await requirePage('admin', '/welcome')
  const rt = await runtime()
  const { config, files, writable } = rt.config.current
  const state = await readWizard()
  const asked = (await searchParams).step
  const reg = integrationRegistry()
  const themes = await listThemes(rt.themeDirs)
  return (
    <Wizard
      initialStep={typeof asked === 'string' ? (asked as typeof state.step) : state.step}
      completed={state.completed}
      writable={writable}
      configDir={rt.env.configDir}
      publicUrl={rt.env.publicUrl}
      basics={{
        title: config?.settings.title ?? 'Portalgoo',
        theme: config?.settings.theme ?? 'default',
        publicView: config?.settings.auth.publicView ?? false,
        themes: themes.map((t) => ({ id: t.id, name: t.name })),
      }}
      hosts={(config?.hosts ?? []).map((h) => ({ id: h.id, name: h.name, agent: h.agent }))}
      hostsHash={files?.hosts.hash ?? null}
      integrations={(config?.integrations ?? []).map((i) => ({
        id: i.id,
        name: i.name ?? reg.get(i.type)?.name ?? i.id,
        type: i.type,
      }))}
      types={reg
        .list()
        .filter((d) => d.type !== 'fake')
        .map((d) => ({ type: d.type, name: d.name, icon: d.icon, category: d.category }))
        .sort((a, b) => a.name.localeCompare(b.name))}
      health={
        ((config?.dashboard.widgets.find((w) => w.type === 'health') as { cards?: unknown[] } | undefined)?.cards ?? [])
          .filter((c): c is string => typeof c === 'string')
      }
      hasHealth={!!config?.dashboard.widgets.some((w) => w.type === 'health')}
      suggestedTopic={`portalgoo-${randomBytes(6).toString('hex')}`}
      alertChannels={(config?.alerts?.channels ?? []).map((c) => ({ id: c.id, type: c.type }))}
    />
  )
}
