import { PageHeader } from '../page-header'
import type { PortalgooConfig } from '@portalgoo/core/config'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { runtime } from '@/lib/server/runtime'
import { requirePage } from '@/lib/server/session'
import { DeleteSecretButton, SetSecretButton } from './secret-controls'

export const metadata = { title: 'Keys and passwords' }

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

/** Which secrets the config refers to, and from where: integration instances and single sign-on. */
function references(config: PortalgooConfig | null): Map<string, string[]> {
  const refs = new Map<string, string[]>()
  const add = (name: string, where: string) => refs.set(name, [...(refs.get(name) ?? []), where])
  const walk = (v: unknown, where: string) => {
    if (!v || typeof v !== 'object') return
    if (!Array.isArray(v) && typeof (v as { secret?: unknown }).secret === 'string' && Object.keys(v).length === 1)
      return add((v as { secret: string }).secret, where)
    for (const child of Object.values(v)) walk(child, where)
  }
  for (const i of config?.integrations ?? []) walk(i, i.name ?? i.id)
  for (const c of config?.alerts?.channels ?? []) walk(c, `alerts to ${c.name ?? c.id}`)
  const sso = config?.settings.auth.oidc.clientSecret
  if (sso) add(sso.secret, 'single sign-on')
  return refs
}

export default async function SecretsSettingsPage() {
  await requirePage('admin', '/settings/secrets')
  const rt = await runtime()
  const [stored, refs] = [await rt.secrets.list(), references(rt.config.current.config)]
  const names = [...new Set([...stored.map((s) => s.name), ...refs.keys()])].sort()
  return (
    <div className="space-y-6">
      <PageHeader title="Keys and passwords" action={<SetSecretButton />}>
        The API keys and passwords Portalgoo uses to talk to your apps. They&apos;re stored encrypted, and once saved
        they&apos;re never shown again. Usually you&apos;ll set them while adding an app.
      </PageHeader>
      <Card className="py-0">
        <CardContent className="p-0">
          {names.length === 0 ? (
            <p className="text-muted-foreground p-4 text-sm">None yet, and none of your apps need one.</p>
          ) : (
            <ul className="divide-y">
              {names.map((name) => {
                const s = stored.find((x) => x.name === name)
                const usedBy = refs.get(name) ?? []
                return (
                  <li
                    key={name}
                    className={`relative flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between ${s?.source !== 'environment' ? 'hover:bg-accent/50 transition-colors' : ''}`}
                  >
                    <div className="min-w-0">
                      <p className="truncate font-mono text-sm">{name}</p>
                      <p className="text-muted-foreground mt-1 text-xs">
                        {!s ? (
                          <span className="text-status-warn">Not set</span>
                        ) : s.source === 'environment' ? (
                          `From the environment (PORTALGOO_SECRET_${name.toUpperCase()})`
                        ) : (
                          `Set${s.updatedAt ? ` ${dateFmt.format(new Date(s.updatedAt * 1000))}` : ''}`
                        )}
                        {' · '}
                        {usedBy.length > 0 ? `Used by ${usedBy.join(', ')}` : 'Not used any more'}
                      </p>
                    </div>
                    {s?.source !== 'environment' && (
                      <div className="flex gap-2">
                        <SetSecretButton name={name} replace={!!s} stretched />
                        {s && <DeleteSecretButton name={name} inUse={usedBy.length > 0} />}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>For whoever runs the server</CardTitle>
          <CardDescription>
            A variable named <code>PORTALGOO_SECRET_&lt;NAME&gt;</code> wins over a stored value, and can only be changed
            where Portalgoo runs. Values are encrypted with <code>PORTALGOO_SECRET_KEY</code>; keep that key safe, since
            without it stored secrets can&apos;t be read.
          </CardDescription>
        </CardHeader>
      </Card>
    </div>
  )
}
