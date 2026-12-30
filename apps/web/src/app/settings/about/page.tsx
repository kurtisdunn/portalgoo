import { PageHeader } from '../page-header'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { REPO_URL } from '@/lib/repo'
import { loadedPlugins, pluginProblems } from '@/lib/server/integrations'
import { runtime } from '@/lib/server/runtime'
import { requirePage } from '@/lib/server/session'
import { buildInfo } from '@/lib/server/version'

export const metadata = { title: 'About' }

const DIALECT = { sqlite: 'SQLite', postgres: 'Postgres', mysql: 'MySQL' } as const

/** Settings > About (SPEC.md, Settings UI): what's running, for bug reports and for checking an upgrade landed. */
export default async function AboutSettingsPage() {
  await requirePage('admin', '/settings/about')
  const rt = await runtime()
  const { version, commit } = buildInfo()
  const { config, writable } = rt.config.current
  const enabled = config?.settings.plugins ?? []
  const plugins = loadedPlugins().plugins
  const problems = pluginProblems()
  const rows: [string, React.ReactNode][] = [
    ['Version', <span key="v" className="font-mono">{version}</span>],
    ['Commit', <span key="c" className="font-mono">{commit}</span>],
    [
      'Source',
      <a key="s" href={REPO_URL} target="_blank" rel="noreferrer" className="break-all underline underline-offset-4">
        {REPO_URL.replace('https://', '')}
      </a>,
    ],
    ['Licence', 'AGPL-3.0'],
    ['Database', `${DIALECT[rt.conn.dialect]} (${rt.conn.describe.replace(/^\S+ at /, '')})`],
    ['Config folder', <span key="d" className="break-all font-mono text-xs">{rt.env.configDir}</span>],
    [
      'Config files',
      writable ? 'Writable: settings pages save to them' : 'Read-only: change them where they come from',
    ],
    ['Public address', <span key="u" className="break-all">{rt.env.publicUrl}</span>],
    ['Running since', new Date(rt.startedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })],
  ]
  return (
    <div className="space-y-6">
      <PageHeader title="About">What&apos;s running, for bug reports and for checking an upgrade.</PageHeader>
      <Card>
        <CardContent>
          <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[auto_1fr]">
            {rows.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="min-w-0">{v}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Plugins</CardTitle>
          <CardDescription>
            Bundled with this build and turned on with <code>plugins:</code> in portalgoo.yaml.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {plugins.length === 0 && <p className="text-muted-foreground">None turned on.</p>}
          <ul className="space-y-1">
            {plugins.map((p) => (
              <li key={p.manifest.id} className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{p.manifest.name}</span>
                <Badge variant="outline" className="font-mono">
                  {p.manifest.id} {p.manifest.version}
                </Badge>
              </li>
            ))}
          </ul>
          {problems.map((m) => (
            <p key={m} className="text-destructive">
              {m}
            </p>
          ))}
          {enabled.length > 0 && plugins.length === 0 && problems.length === 0 && (
            <p className="text-muted-foreground">Listed but not loaded: {enabled.join(', ')}</p>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
