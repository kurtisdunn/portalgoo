import { Alert, AlertDescription } from '@/components/ui/alert'
import { hostViews } from '@/lib/server/hosts'
import { runtime } from '@/lib/server/runtime'
import { requirePage } from '@/lib/server/session'
import { listHostTokens } from './actions'
import { HostsManager } from './hosts-manager'
import { SavedIn } from '../page-header'

export const metadata = { title: 'Machines' }

export default async function HostsSettingsPage() {
  await requirePage('admin', '/settings/hosts')
  const rt = await runtime()
  const { writable, files } = rt.config.current
  const [rows, views] = await Promise.all([listHostTokens(), hostViews(rt)])
  return (
    <div>
      {!writable && (
        <Alert className="mb-6">
          <AlertDescription>
            The config folder ({rt.env.configDir}) is read-only, so new machines are added in the file by hand.
            Connecting the agent still works here.
          </AlertDescription>
        </Alert>
      )}
      <HostsManager
        rows={rows}
        views={views.hosts.map((h) => ({
          id: h.id,
          state: h.state,
          pill: h.pill,
          agentVersion: h.snapshot?.agent?.version ?? null,
          agentOs: h.snapshot?.agent ? `${h.snapshot.agent.os}/${h.snapshot.agent.arch}` : null,
          ping: h.snapshot?.ping ? true : false,
        }))}
        now={views.now}
        writable={writable}
        hash={files?.hosts.hash ?? null}
      />
      <SavedIn file="hosts.yaml">Agent tokens are kept in Portalgoo&apos;s database.</SavedIn>
    </div>
  )
}
