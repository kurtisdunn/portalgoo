import { PageHeader, SavedIn } from '../page-header'
import { formatDate, formatRelativeTime, formatValue } from '@portalgoo/core/format'
import { historyStats } from '@portalgoo/db'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { runtime } from '@/lib/server/runtime'
import { requirePage } from '@/lib/server/session'
import { PruneButton, RetentionForm } from './history-controls'

export const metadata = { title: 'History' }

const TABLE_WORDS = {
  samples_raw: { name: 'Minute by minute', keep: 'raw' },
  samples_15m: { name: 'Every 15 minutes', keep: 'medium' },
  samples_1h: { name: 'Hourly', keep: 'long' },
  events: { name: 'Events', keep: null },
} as const

const SOURCE_WORDS: Record<string, string> = { host: 'machines', instance: 'integrations', plugin: 'plugin collectors' }

/** Settings > History (SPEC.md, Settings UI): how long each kind of history is kept, how big it is, prune now. */
export default async function HistorySettingsPage() {
  await requirePage('admin', '/settings/history')
  const rt = await runtime()
  const { config, writable } = rt.config.current
  const h = config?.settings.history ?? { raw: '2d', medium: '90d', long: '365d', postgresUnloggedRaw: true }
  const stats = await historyStats(rt.conn)
  const now = new Date()
  const bytes = (n: number | null) => (n == null ? 'Not known' : formatValue(n, 'bytes'))
  const totalSeries = Object.values(stats.series).reduce((a, b) => a + b, 0)
  return (
    <div className="space-y-6">
      <PageHeader title="History">
        How far back the charts go. Portalgoo clears out anything older on its own, every hour.
      </PageHeader>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Keep for</h2>
          </CardTitle>
          <CardDescription>
            Longer means charts that reach further back, and a bigger database.
            {!writable && ' The config folder is read-only, so change it where portalgoo.yaml comes from.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <RetentionForm
            initial={{
              raw: h.raw,
              medium: h.medium,
              long: h.long,
              ...(rt.conn.dialect === 'postgres' ? { postgresUnloggedRaw: h.postgresUnloggedRaw } : {}),
            }}
            postgres={rt.conn.dialect === 'postgres'}
            writable={writable}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>What&apos;s stored</h2>
          </CardTitle>
          <CardDescription>
            {totalSeries.toLocaleString('en-GB')} things tracked
            {totalSeries > 0 &&
              ` (${Object.entries(stats.series)
                .map(([k, n]) => `${n.toLocaleString('en-GB')} from ${SOURCE_WORDS[k] ?? k}`)
                .join(', ')})`}
            . The whole database: {bytes(stats.databaseBytes)}.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Detail</TableHead>
                <TableHead className="text-right">Rows</TableHead>
                <TableHead className="text-right">Size</TableHead>
                <TableHead>Oldest</TableHead>
                <TableHead className="max-sm:hidden">Kept for</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {stats.tables.map((t) => {
                const w = TABLE_WORDS[t.table]
                return (
                  <TableRow key={t.table}>
                    <TableCell className="whitespace-normal">
                      <span className="font-medium">{w.name}</span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{t.rows.toLocaleString('en-GB')}</TableCell>
                    <TableCell className="text-right tabular-nums">{bytes(t.bytes)}</TableCell>
                    <TableCell>
                      {t.oldest == null ? (
                        <span className="text-muted-foreground">Empty</span>
                      ) : (
                        <span title={formatDate(new Date(t.oldest * 1000))}>
                          {formatRelativeTime(new Date(t.oldest * 1000), now)}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="max-sm:hidden">{spoken(w.keep ? h[w.keep] : '365d')}</TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
          <div className="flex flex-wrap items-center gap-3">
            <PruneButton />
            <p className="text-muted-foreground text-sm">Doesn&apos;t wait for the hourly clean-up.</p>
          </div>
        </CardContent>
      </Card>
      <SavedIn file="portalgoo.yaml">Under <code className="font-mono">history:</code>.</SavedIn>
    </div>
  )
}

const UNIT_WORDS: Record<string, string> = { s: 'second', m: 'minute', h: 'hour', d: 'day', w: 'week' }
/** "90d" as "90 days". */
function spoken(d: string) {
  const m = /^(\d+)([smhdw])$/.exec(d)
  if (!m) return d
  const n = Number(m[1])
  return `${n} ${UNIT_WORDS[m[2]!]}${n === 1 ? '' : 's'}`
}
