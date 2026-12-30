'use client'

/**
 * Settings > Machines (SPEC.md Settings UI): every machine with its state, agent version and tokens. Add a machine,
 * make a token (shown once, with the agent config and install commands), wait for its first batch, revoke tokens.
 */
import { formatDate, formatRelativeTime } from '@portalgoo/core/format'
import type { HostState } from '@portalgoo/core/status'
import { Check, Copy, KeyRound, Loader2, Plug, Plus, TriangleAlert } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { StatusDot } from '@/components/status-dot'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { InstallCommand } from '@/lib/server/hosts'
import { checkFirstBatch, createHostToken, revokeHostToken, type HostTokenRow } from './actions'
import { addHost } from './host-actions'
import { PageHeader } from '../page-header'

interface View {
  id: string
  state: HostState
  pill: string
  agentVersion: string | null
  agentOs: string | null
  ping: boolean
}

export type NewToken = { hostId: string; hostName: string; id: string; token: string; config: string; install: InstallCommand[] }

const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)

export function CopyBlock({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="relative">
      <pre
        aria-label={label}
        tabIndex={0}
        className="bg-muted max-h-48 overflow-auto rounded-lg p-3 pr-12 font-mono text-xs leading-relaxed whitespace-pre-wrap break-all"
      >
        {text}
      </pre>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="absolute top-1 right-1 size-10 sm:size-8"
        aria-label={copied ? `${label} copied` : `Copy ${label.toLowerCase()}`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text)
            setCopied(true)
            setTimeout(() => setCopied(false), 2000)
          } catch {
            toast.error("The browser didn't allow copying. Select the text and copy it by hand.")
          }
        }}
      >
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      </Button>
    </div>
  )
}

/**
 * A new token, the ways to install the agent with it, and a live "waiting for the first batch" line. Used by Settings >
 * Hosts (in a dialog) and the setup wizard. `onConnected` fires once when the first batch arrives.
 */
export function ConnectPanel({ token, onConnected }: { token: NewToken; onConnected?: () => void }) {
  const [received, setReceived] = useState<number | null>(null)
  useEffect(() => {
    if (received) return
    let stop = false
    const tick = async () => {
      if (document.visibilityState !== 'visible') return
      const r = await checkFirstBatch(token.id).catch(() => null)
      if (!stop && r?.received) {
        setReceived(r.at ?? Math.floor(Date.now() / 1000))
        onConnected?.()
      }
    }
    const iv = setInterval(tick, 3000)
    void tick()
    return () => {
      stop = true
      clearInterval(iv)
    }
  }, [token.id, received, onConnected])
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <p className="text-sm font-medium">Token</p>
        <CopyBlock text={token.token} label="Token" />
      </div>
      <Tabs defaultValue={token.install[0]?.platform ?? 'config'}>
        <TabsList className="w-full flex-wrap">
          {token.install.map((c) => (
            <TabsTrigger key={c.platform} value={c.platform} className="min-h-9">
              {c.label}
            </TabsTrigger>
          ))}
          <TabsTrigger value="config" className="min-h-9">
            Config file
          </TabsTrigger>
        </TabsList>
        {token.install.map((c) => (
          <TabsContent key={c.platform} value={c.platform} className="space-y-2 pt-2">
            {c.archive && (
              <p className="text-muted-foreground text-sm">
                Download <span className="text-foreground font-mono text-xs">{c.archive}</span> to the machine from{' '}
                <a href={c.downloadUrl ?? undefined} target="_blank" rel="noreferrer" className="text-foreground underline underline-offset-4">
                  the release page
                </a>
                , then run:
              </p>
            )}
            <CopyBlock text={c.command} label={`${c.label} install command`} />
            {c.note && <p className="text-muted-foreground text-xs">{c.note}</p>}
          </TabsContent>
        ))}
        <TabsContent value="config" className="space-y-2 pt-2">
          <p className="text-muted-foreground text-sm">
            /etc/portalgoo-agent.yaml on Linux, /Library/Application Support/portalgoo-agent/config.yaml on a Mac,
            C:\ProgramData\portalgoo-agent\config.yaml on Windows.
          </p>
          <CopyBlock text={token.config} label="Agent config" />
        </TabsContent>
      </Tabs>
      <p role="status" aria-live="polite" className="flex items-center gap-2 rounded-lg border p-3 text-sm">
        {received ? (
          <>
            <Check className="text-status-up size-4" aria-hidden />
            Connected. The first report arrived {formatRelativeTime(received)}.
          </>
        ) : (
          <>
            <Loader2 className="text-muted-foreground size-4 animate-spin" aria-hidden />
            Waiting for the agent&apos;s first report. Keep this open; it checks every few seconds.
          </>
        )}
      </p>
    </div>
  )
}

function TokenDialog({ token, onClose }: { token: NewToken; onClose: () => void }) {
  const [done, setDone] = useState(false)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Connect {token.hostName}</DialogTitle>
          <DialogDescription>
            Run one of the commands below on {token.hostName} to install the agent. The token in it is shown only
            once, so copy it now. This window notices when the first report arrives.
          </DialogDescription>
        </DialogHeader>
        <ConnectPanel token={token} onConnected={() => setDone(true)} />
        <DialogFooter>
          <DialogClose asChild>
            <Button>{done ? 'Done' : 'Close'}</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function AddHostDialog({
  open,
  onClose,
  hash,
  onAdded,
}: {
  open: boolean
  onClose: () => void
  hash: string | null
  onAdded: (id: string, name: string, agent: boolean) => void
}) {
  const [name, setName] = useState('')
  const [id, setId] = useState('')
  const [idTouched, setIdTouched] = useState(false)
  const [agent, setAgent] = useState<'agent' | 'ping'>('agent')
  const [sleepsOnIdle, setSleepsOnIdle] = useState(false)
  const [error, setError] = useState<{ field?: string; text: string } | null>(null)
  const [pending, start] = useTransition()
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    start(async () => {
      const r = await addHost(
        {
          id: idTouched ? id : slugify(name),
          name,
          role: String(f.get('role') ?? ''),
          icon: String(f.get('icon') ?? ''),
          agent: agent === 'agent',
          ping: String(f.get('ping') ?? ''),
          asleep: String(f.get('asleep') ?? '')
            .split(/[,\s]+/)
            .filter(Boolean),
          sleepsOnIdle,
        },
        hash,
      )
      if (!r.ok) return setError({ field: r.field, text: r.error })
      toast.success(r.message)
      onAdded(r.id, name, agent === 'agent')
    })
  }
  const err = (field: string) => (error?.field === field ? error.text : undefined)
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={submit} className="space-y-5" noValidate>
          <DialogHeader>
            <DialogTitle>Add a machine</DialogTitle>
            <DialogDescription>A computer, NAS or anything else on the network. With the agent, Portalgoo gives you the install command next.</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field data-invalid={!!err('name')}>
              <FieldLabel htmlFor="host-name">Name</FieldLabel>
              <Input id="host-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Media server" required />
              <FieldError>{err('name')}</FieldError>
            </Field>
            <Field data-invalid={!!err('id')}>
              <FieldLabel htmlFor="host-id">Id</FieldLabel>
              <Input
                id="host-id"
                className="font-mono"
                value={idTouched ? id : slugify(name)}
                onChange={(e) => {
                  setIdTouched(true)
                  setId(e.target.value)
                }}
              />
              <FieldDescription>A short name the config uses for it. Lower-case letters, digits and dashes.</FieldDescription>
              <FieldError>{err('id')}</FieldError>
            </Field>
            <Field>
              <FieldLabel htmlFor="host-role">
                Role <span className="text-muted-foreground font-normal">(optional)</span>
              </FieldLabel>
              <Input id="host-role" name="role" placeholder="Docker host, backups" />
            </Field>
            <Field>
              <FieldLabel htmlFor="host-icon">
                Icon <span className="text-muted-foreground font-normal">(optional)</span>
              </FieldLabel>
              <Input id="host-icon" name="icon" placeholder="server" />
            </Field>
            <Field>
              <FieldLabel>How Portalgoo watches it</FieldLabel>
              <RadioGroup value={agent} onValueChange={(v) => setAgent(v as 'agent' | 'ping')} className="gap-2">
                <label className="hover:bg-accent flex min-h-10 cursor-pointer items-start gap-2.5 rounded-md p-2 text-sm">
                  <RadioGroupItem value="agent" className="mt-0.5" />
                  <span>
                    <span className="font-medium">With the agent</span>
                    <span className="text-muted-foreground block text-xs">CPU, memory, disks, containers and history.</span>
                  </span>
                </label>
                <label className="hover:bg-accent flex min-h-10 cursor-pointer items-start gap-2.5 rounded-md p-2 text-sm">
                  <RadioGroupItem value="ping" className="mt-0.5" />
                  <span>
                    <span className="font-medium">By ping only</span>
                    <span className="text-muted-foreground block text-xs">Up or down, for routers and printers.</span>
                  </span>
                </label>
              </RadioGroup>
            </Field>
            {agent === 'ping' && (
              <Field data-invalid={!!err('ping')}>
                <FieldLabel htmlFor="host-ping">Address to ping</FieldLabel>
                <Input id="host-ping" name="ping" placeholder="192.168.1.1" />
                <FieldError>{err('ping')}</FieldError>
              </Field>
            )}
            <Field data-invalid={!!err('asleep')}>
              <FieldLabel htmlFor="host-asleep">
                Off on purpose <span className="text-muted-foreground font-normal">(optional)</span>
              </FieldLabel>
              <Input id="host-asleep" name="asleep" placeholder="01:00-07:00" />
              <FieldDescription>Times it sleeps, so it shows grey instead of red. Separate several with commas.</FieldDescription>
              <FieldError>{err('asleep')}</FieldError>
            </Field>
            {agent === 'agent' && (
              <label className="flex min-h-10 cursor-pointer items-start gap-2.5 text-sm">
                <Checkbox checked={sleepsOnIdle} onCheckedChange={(c) => setSleepsOnIdle(c === true)} className="mt-0.5" />
                <span>
                  <span className="font-medium">Sleeps when idle</span>
                  <span className="text-muted-foreground block text-xs">Any silence counts as asleep, never down. For Macs that nap.</span>
                </span>
              </label>
            )}
          </FieldGroup>
          {error && !error.field && (
            <p role="alert" className="text-destructive text-sm">
              {error.text}
            </p>
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="animate-spin" aria-hidden />} Add machine
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function HostsManager({
  rows,
  views,
  now,
  writable,
  hash,
}: {
  rows: HostTokenRow[]
  views: View[]
  now: number
  writable: boolean
  hash: string | null
}) {
  const router = useRouter()
  const [adding, setAdding] = useState(false)
  const [token, setToken] = useState<NewToken | null>(null)
  const [revoking, setRevoking] = useState<{ id: string; hint: string; host: string } | null>(null)
  const [pending, start] = useTransition()
  const byId = new Map(views.map((v) => [v.id, v]))

  const makeToken = (hostId: string, hostName: string) =>
    start(async () => {
      const r = await createHostToken(hostId)
      if (!r.ok) return void toast.error(r.error)
      setToken({ hostId, hostName, id: r.id, token: r.token, config: r.config, install: r.install })
      router.refresh()
    })

  return (
    <>
      <PageHeader
        title="Machines"
        action={
          writable && (
            <Button onClick={() => setAdding(true)} className="h-11 sm:h-9">
              <Plus aria-hidden /> Add a machine
            </Button>
          )
        }
      >
        The computers and devices in the house. Ones running the Portalgoo agent report their CPU, memory and disks every
        minute; the rest are pinged to check they&apos;re on.
      </PageHeader>

      {rows.length === 0 && (
        <div className="rounded-xl border border-dashed p-8 text-center">
          <p className="font-medium">No machines yet</p>
          <p className="text-muted-foreground mt-1 text-sm">Add one, then install the agent on it to see how it&apos;s doing.</p>
        </div>
      )}

      <ul className="space-y-3">
        {rows.map((row) => {
          const v = byId.get(row.hostId)
          const live = row.tokens.filter((t) => !t.revokedAt)
          const revoked = row.tokens.filter((t) => t.revokedAt)
          return (
            <li key={row.hostId} className="rounded-xl border">
              <div className="hover:bg-accent/50 relative flex min-h-16 flex-wrap items-center gap-x-3 gap-y-2 rounded-t-xl px-4 py-3 transition-colors last:rounded-b-xl">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">
                    <Link
                      href={`/hosts/${encodeURIComponent(row.hostId)}`}
                      className="after:absolute after:inset-0 after:rounded-[inherit] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
                    >
                      {row.name}
                    </Link>
                  </p>
                  <p className="text-muted-foreground mt-0.5 text-xs">
                    {row.agent
                      ? v?.agentVersion
                        ? `Agent ${v.agentVersion} on ${v.agentOs}`
                        : live.length
                          ? 'Waiting for the agent to report'
                          : 'Not connected yet'
                      : 'Checked by ping'}
                    {row.lastBatchAt ? ` · last report ${formatRelativeTime(row.lastBatchAt, now)}` : ''}
                  </p>
                </div>
                {v && !(row.agent && !live.length && !v.agentVersion) && <StatusDot status={v.state} word={v.pill} showWord />}
                {row.agent && (
                  <Button
                    className="relative z-10 h-11 sm:h-8"
                    variant={live.length ? 'outline' : 'default'}
                    size="sm"
                    disabled={pending}
                    onClick={() => makeToken(row.hostId, row.name)}
                  >
                    {live.length ? (
                      <>
                        <KeyRound aria-hidden /> New token
                      </>
                    ) : (
                      <>
                        <Plug aria-hidden /> Connect
                      </>
                    )}
                  </Button>
                )}
              </div>
              {row.warnings && (row.warnings.droppedKeys?.length || row.warnings.rejectedBatches) ? (
                <div className="flex gap-2 border-t px-4 py-3 text-sm">
                  <TriangleAlert className="text-status-warn mt-0.5 size-4 shrink-0" aria-hidden />
                  <div>
                    {row.warnings.droppedKeys?.length ? (
                      <p>
                        {row.warnings.droppedKeys.length} metric{row.warnings.droppedKeys.length > 1 ? 's were' : ' was'}{' '}
                        dropped over the 400-key limit
                        {row.warnings.droppedAt ? ` (${formatRelativeTime(row.warnings.droppedAt, now)})` : ''}: turn off
                        collectors the machine doesn&apos;t need.
                      </p>
                    ) : null}
                    {row.warnings.rejectedBatches ? (
                      <p>
                        {row.warnings.rejectedBatches} batch{row.warnings.rejectedBatches > 1 ? 'es were' : ' was'} turned
                        away for a timestamp far from Portalgoo&apos;s clock. Check the machine&apos;s time.
                      </p>
                    ) : null}
                  </div>
                </div>
              ) : null}
              {row.agent && row.tokens.length > 0 && (
                <div className="relative overflow-x-auto border-t">
                  <table className="w-full text-sm">
                    <caption className="sr-only">Tokens for {row.name}</caption>
                    <thead className="text-muted-foreground text-xs">
                      <tr>
                        <th scope="col" className="px-4 py-2 text-left font-medium">
                          Token
                        </th>
                        <th scope="col" className="px-4 py-2 text-left font-medium">
                          Made
                        </th>
                        <th scope="col" className="px-4 py-2 text-left font-medium">
                          Last used
                        </th>
                        <th scope="col" className="px-4 py-2 text-right font-medium">
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...live, ...revoked].map((t) => (
                        <tr key={t.id} className="border-t">
                          <td className="px-4 py-2 font-mono text-xs">{t.hint}</td>
                          <td className="text-muted-foreground px-4 py-2 text-xs">
                            {formatDate(t.createdAt)}
                            {t.createdBy ? ` by ${t.createdBy}` : ''}
                          </td>
                          <td className="text-muted-foreground px-4 py-2 text-xs">
                            {t.lastUsedAt ? formatRelativeTime(t.lastUsedAt, now) : 'Never'}
                          </td>
                          <td className="px-4 py-1 text-right">
                            {t.revokedAt ? (
                              <Badge variant="outline">Revoked {formatDate(t.revokedAt)}</Badge>
                            ) : (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="text-destructive min-h-10 sm:min-h-8"
                                onClick={() => setRevoking({ id: t.id, hint: t.hint, host: row.name })}
                              >
                                Revoke
                              </Button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </li>
          )
        })}
      </ul>

      <AddHostDialog
        key={adding ? 'open' : 'closed'}
        open={adding}
        hash={hash}
        onClose={() => setAdding(false)}
        onAdded={(id, name, agent) => {
          setAdding(false)
          router.refresh()
          if (agent) makeToken(id, name)
        }}
      />
      {token && (
        <TokenDialog
          token={token}
          onClose={() => {
            setToken(null)
            router.refresh()
          }}
        />
      )}
      <Dialog open={!!revoking} onOpenChange={(o) => !o && setRevoking(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Revoke token {revoking?.hint}?</DialogTitle>
            <DialogDescription>
              {revoking?.host}&apos;s agent stops being accepted with this token straight away. Make a new token first if
              the machine should keep reporting.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Keep it</Button>
            </DialogClose>
            <Button
              variant="destructive"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await revokeHostToken(revoking!.id)
                  if (r.ok) toast.success('Token revoked.')
                  else toast.error("That token was already gone. Reload to see the current list.")
                  setRevoking(null)
                  router.refresh()
                })
              }
            >
              Revoke token
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
