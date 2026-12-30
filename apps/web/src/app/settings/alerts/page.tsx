import { PageHeader, SavedIn } from '../page-header'
import type { AlertStates } from '@portalgoo/core/alerts'
import { formatRelativeTime } from '@portalgoo/core/format'
import { getState, nowSeconds } from '@portalgoo/db'
import { StatusDot } from '@/components/status-dot'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { runtime } from '@/lib/server/runtime'
import { requirePage } from '@/lib/server/session'
import { AlertsEditor } from './alerts-editor'

export const metadata = { title: 'Alerts' }

const EXAMPLE = `channels:
  - id: phone
    type: ntfy
    topic: my-homelab-alerts
rules:
  - id: disk-full
    name: Disk nearly full
    metric: disk
    above: 90
    for: 10m
  - id: host-silent
    name: Machine not responding
    host: silent
    for: 5m
    urgent: true
  - id: backups
    name: Backups failing
    health: backups
quietHours: 23:00-07:00`



/** Settings > Alerts (SPEC.md "Alerts"): channels with Send test, rules, what's firing now and what happened lately. */
export default async function AlertsSettingsPage() {
  await requirePage('admin', '/settings/alerts')
  const rt = await runtime()
  const { config, files, writable } = rt.config.current
  const alerts = config?.alerts ?? { channels: [], rules: [], quietHours: undefined, repeat: undefined }
  const firing = Object.entries((JSON.parse((await getState(rt.conn, 'alerts.firing')) ?? '{}') as AlertStates) ?? {})
  const recent = await rt.conn.db
    .selectFrom('events')
    .select(['ts', 'source_id', 'data'])
    .where('source_kind', '=', 'alert')
    .orderBy('ts', 'desc')
    .limit(30)
    .execute()
  const now = nowSeconds()
  const ruleName = (id: string) => alerts.rules.find((r) => r.id === id)?.name ?? id
  const fileName = files?.alerts?.path?.split('/').pop() ?? 'alerts.yaml'

  return (
    <div className="space-y-8">
      <PageHeader title="Alerts">
        A message to your phone or chat when something goes wrong, and another when it&apos;s fine again. Never one
        per check, and never for a machine that&apos;s asleep on purpose.
      </PageHeader>

      {firing.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Going on now</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {firing.map(([key, s]) => (
                <li key={key} className="flex flex-wrap items-baseline gap-x-3 py-2">
                  <StatusDot status="down" showWord={false} />
                  <span className="font-medium">{s.subject}</span>
                  <span className="text-muted-foreground">
                    {ruleName(s.ruleId)}: {s.words}, since {formatRelativeTime(s.since, now)}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <AlertsEditor
        rules={alerts.rules}
        channels={alerts.channels}
        quietHours={alerts.quietHours ?? ''}
        repeat={alerts.repeat ?? ''}
        hosts={(config?.hosts ?? []).map((h) => ({ id: h.id, name: h.name }))}
        instances={(config?.integrations ?? []).map((i) => ({ id: i.id, name: i.name ?? i.id }))}
        writable={writable}
      />
      {alerts.rules.length === 0 && (
        <details className="text-sm">
          <summary className="text-muted-foreground hover:text-foreground cursor-pointer">Prefer the file? An example for {fileName}</summary>
          <pre className="bg-muted mt-2 overflow-x-auto rounded-lg p-3 text-xs">{EXAMPLE}</pre>
        </details>
      )}

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Recent alerts</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {recent.length === 0 ? (
            <p className="text-muted-foreground text-sm">Nothing yet. Alerts that were sent show up here.</p>
          ) : (
            <ul className="divide-y text-sm">
              {recent.map((e) => {
                const d = JSON.parse(e.data ?? '{}') as { state?: string; subject?: string; words?: string }
                return (
                  <li key={`${e.ts}-${e.source_id}-${d.subject}`} className="flex flex-wrap items-baseline gap-x-3 py-2">
                    <StatusDot status={d.state === 'firing' ? 'down' : 'up'} showWord={false} />
                    <span className="font-medium">{d.subject}</span>
                    <span className="text-muted-foreground">
                      {ruleName(e.source_id)} {d.state === 'firing' ? 'started' : 'ended'}: {d.words},{' '}
                      {formatRelativeTime(Number(e.ts), now)}
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
        </CardContent>
      </Card>
      <SavedIn file={fileName} />
    </div>
  )
}
