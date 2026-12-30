'use client'

/**
 * Settings > Alerts, editing (SPEC.md "Alerts"): add, change and remove rules and channels, and set quiet hours and
 * the default reminder. Writes alerts.yaml through the server actions; secret values (tokens, passwords, a Discord
 * webhook URL) go to the secret store first and the file only names them.
 */
import type { AlertChannel, AlertRule } from '@portalgoo/core/config'
import { Loader2, Pencil, Plus, Trash2 } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { setSecretAction } from '@/app/settings/secrets/actions'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  deleteChannel,
  deleteRule,
  saveAlertTiming,
  saveChannel,
  saveRule,
  type EditResult,
} from './actions'
import { TestButton } from './test-button'

export interface EditorProps {
  rules: AlertRule[]
  channels: AlertChannel[]
  quietHours: string
  repeat: string
  hosts: { id: string; name: string }[]
  instances: { id: string; name: string }[]
  writable: boolean
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)

const METRICS = ['cpu', 'ram', 'disk', 'temp', 'gpu', 'load', 'battery', 'swap'] as const

function ruleWhat(r: AlertRule): string {
  if ('metric' in r)
    return `${r.metric} ${r.above !== undefined ? `over ${r.above}` : `under ${r.below}`}${r.hosts ? ` on ${r.hosts.join(', ')}` : ''}`
  if ('host' in r)
    return `a machine ${r.host === 'silent' ? 'not responding' : r.host === 'needs-a-look' ? 'needing a look' : 'not up'}${r.hosts ? ` (${r.hosts.join(', ')})` : ''}`
  if ('health' in r) return `the ${r.health} card turning ${r.level === 'down' ? 'red' : 'yellow or red'}`
  return `${r.instances ? r.instances.join(', ') : 'any app'} ${r.service === 'down' ? 'down' : 'down or needing a look'}`
}

function channelWhere(c: AlertChannel): string {
  switch (c.type) {
    case 'ntfy':
      return `${c.url.replace(/^https?:\/\//, '')}, topic ${c.topic}`
    case 'email':
      return `${c.to.join(', ')} through ${c.host}`
    case 'webhook':
      return c.url.replace(/^(https?:\/\/[^/]+).*/, '$1/…')
    case 'discord':
      return 'a Discord channel'
  }
}

function useSave() {
  const router = useRouter()
  const [pending, start] = useTransition()
  const run = (fn: () => Promise<EditResult>, after?: () => void) =>
    start(async () => {
      const r = await fn()
      if (r.ok) {
        toast.success(r.message)
        after?.()
        router.refresh()
      } else toast.error(r.error)
    })
  return { pending, run }
}

export function AlertsEditor(props: EditorProps) {
  const [rule, setRule] = useState<AlertRule | 'new' | null>(null)
  const [channel, setChannel] = useState<AlertChannel | 'new' | null>(null)
  const { pending, run } = useSave()
  const ro = !props.writable

  return (
    <div className="space-y-8">
      <section className="space-y-3" aria-labelledby="channels-h">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="channels-h" className="font-heading text-lg font-medium">
              Where alerts go
            </h2>
            <p className="text-muted-foreground text-sm">A phone app like ntfy, a chat, or email.</p>
          </div>
          <Button variant="outline" onClick={() => setChannel('new')} disabled={ro} className="h-11 shrink-0 sm:h-9">
            <Plus aria-hidden /> Add a channel
          </Button>
        </div>
        {props.channels.length === 0 ? (
          <p className="text-muted-foreground rounded-xl border border-dashed p-4 text-sm">
            Nowhere yet, so alerts only show on this page. Add a channel to get them on your phone.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Channel</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Goes to</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {props.channels.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="font-medium">{c.name ?? c.id}</TableCell>
                  <TableCell>{c.type}</TableCell>
                  <TableCell className="text-muted-foreground">{channelWhere(c)}</TableCell>
                  <TableCell className="space-x-1 text-right whitespace-nowrap">
                    <TestButton channel={c.id} label={c.name ?? c.id} />
                    <Button variant="ghost" size="sm" onClick={() => setChannel(c)} disabled={ro} aria-label={`Change ${c.name ?? c.id}`}>
                      <Pencil aria-hidden />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={ro || pending}
                      aria-label={`Remove ${c.name ?? c.id}`}
                      onClick={() => run(() => deleteChannel(c.id))}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>

      <section className="space-y-3" aria-labelledby="rules-h">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="rules-h" className="font-heading text-lg font-medium">
              What to watch for
            </h2>
            <p className="text-muted-foreground text-sm">Like a disk filling up, a machine going quiet, or an app down.</p>
          </div>
          <Button variant="outline" onClick={() => setRule('new')} disabled={ro} className="h-11 shrink-0 sm:h-9">
            <Plus aria-hidden /> Add a rule
          </Button>
        </div>
        {props.rules.length === 0 ? (
          <p className="text-muted-foreground rounded-xl border border-dashed p-4 text-sm">
            No rules yet, so nothing will alert.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Rule</TableHead>
                <TableHead>When</TableHead>
                <TableHead>For</TableHead>
                <TableHead>Sends to</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {props.rules.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-medium">
                    {r.name}
                    {r.urgent && <span className="text-muted-foreground ml-2 text-xs">urgent</span>}
                  </TableCell>
                  <TableCell>{ruleWhat(r)}</TableCell>
                  <TableCell>{r.for ?? ('metric' in r || 'host' in r ? '5m' : 'at once')}</TableCell>
                  <TableCell className="text-muted-foreground">{r.notify?.join(', ') ?? 'every channel'}</TableCell>
                  <TableCell className="space-x-1 text-right whitespace-nowrap">
                    <Button variant="ghost" size="sm" onClick={() => setRule(r)} disabled={ro} aria-label={`Change ${r.name}`}>
                      <Pencil aria-hidden />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={ro || pending}
                      aria-label={`Remove ${r.name}`}
                      onClick={() => run(() => deleteRule(r.id))}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>

      <TimingForm quietHours={props.quietHours} repeat={props.repeat} disabled={ro} />

      {rule && (
        <RuleDialog
          rule={rule === 'new' ? null : rule}
          channels={props.channels}
          hosts={props.hosts}
          instances={props.instances}
          taken={props.rules.map((r) => r.id)}
          onClose={() => setRule(null)}
        />
      )}
      {channel && (
        <ChannelDialog
          channel={channel === 'new' ? null : channel}
          taken={props.channels.map((c) => c.id)}
          onClose={() => setChannel(null)}
        />
      )}
    </div>
  )
}

const REMIND = [
  { value: '', label: 'Never' },
  { value: '1h', label: 'Every hour' },
  { value: '3h', label: 'Every 3 hours' },
  { value: '6h', label: 'Every 6 hours' },
  { value: '12h', label: 'Every 12 hours' },
  { value: '1d', label: 'Once a day' },
]
const NEVER = '__never'

/**
 * Quiet hours as two time pickers and reminders as a short list, so nobody has to type "23:00-07:00" or "6h". A value
 * written by hand that doesn't fit (two ranges, "90m") is kept and shown as typed.
 */
function TimingForm({ quietHours, repeat, disabled }: { quietHours: string; repeat: string; disabled: boolean }) {
  const range = /^(\d{2}:\d{2})-(\d{2}:\d{2})$/.exec(quietHours.trim())
  const simple = !quietHours.trim() || !!range
  const [quiet, setQuiet] = useState(!!quietHours.trim())
  const [from, setFrom] = useState(range?.[1] ?? '23:00')
  const [to, setTo] = useState(range?.[2] ?? '07:00')
  const [text, setText] = useState(quietHours)
  const [r, setR] = useState(repeat)
  const { pending, run } = useSave()
  const options = REMIND.some((o) => o.value === repeat) ? REMIND : [...REMIND, { value: repeat, label: `Every ${repeat}` }]
  const q = simple ? (quiet ? `${from}-${to}` : '') : text
  return (
    <section aria-labelledby="timing-h" className="space-y-3">
      <h2 id="timing-h" className="font-heading text-lg font-medium">
        Timing
      </h2>
      <form
        className="space-y-4 rounded-xl border p-4"
        onSubmit={(e) => {
          e.preventDefault()
          run(() => saveAlertTiming({ quietHours: q, repeat: r }))
        }}
      >
        <Field>
          {simple ? (
            <>
              <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium sm:min-h-9">
                <Checkbox checked={quiet} onCheckedChange={(c) => setQuiet(c === true)} disabled={disabled} />
                Quiet hours
              </label>
              {quiet && (
                <div className="flex flex-wrap items-center gap-2 pl-7 text-sm">
                  <span className="text-muted-foreground">From</span>
                  <Input
                    type="time"
                    aria-label="Quiet from"
                    value={from}
                    onChange={(e) => setFrom(e.target.value)}
                    className="h-11 w-32 tabular-nums sm:h-9"
                    disabled={disabled}
                  />
                  <span className="text-muted-foreground">to</span>
                  <Input
                    type="time"
                    aria-label="Quiet until"
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                    className="h-11 w-32 tabular-nums sm:h-9"
                    disabled={disabled}
                  />
                </div>
              )}
            </>
          ) : (
            <>
              <FieldLabel htmlFor="a-quiet">Quiet hours</FieldLabel>
              <Input id="a-quiet" value={text} onChange={(e) => setText(e.target.value)} className="w-56" />
            </>
          )}
          <FieldDescription className="sm:pl-7">
            Only urgent alerts come through at night. The rest wait until morning, and are dropped if the problem has
            gone by then.
          </FieldDescription>
        </Field>
        <Field className="max-w-xs">
          <FieldLabel htmlFor="a-repeat">Remind me while it&apos;s still wrong</FieldLabel>
          <Select value={r || NEVER} onValueChange={(v) => setR(v === NEVER ? '' : v)} disabled={disabled}>
            <SelectTrigger id="a-repeat" className="h-11 w-full sm:h-9 data-[size=default]:h-11 sm:data-[size=default]:h-9">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {options.map((o) => (
                <SelectItem key={o.value || NEVER} value={o.value || NEVER}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Button type="submit" disabled={disabled || pending} className="h-11 sm:h-9">
          {pending && <Loader2 className="animate-spin" aria-hidden />} Save timing
        </Button>
      </form>
    </section>
  )
}

// ---------------------------------------------------------------------------------------------- rule dialog

type RuleKind = 'metric' | 'host' | 'health' | 'service'

function RuleDialog({
  rule,
  channels,
  hosts,
  instances,
  taken,
  onClose,
}: {
  rule: AlertRule | null
  channels: AlertChannel[]
  hosts: EditorProps['hosts']
  instances: EditorProps['instances']
  taken: string[]
  onClose: () => void
}) {
  const initialKind: RuleKind = !rule ? 'metric' : 'metric' in rule ? 'metric' : 'host' in rule ? 'host' : 'health' in rule ? 'health' : 'service'
  const [kind, setKind] = useState<RuleKind>(initialKind)
  const [name, setName] = useState(rule?.name ?? '')
  const [metric, setMetric] = useState(rule && 'metric' in rule ? rule.metric : 'disk')
  const [dir, setDir] = useState<'above' | 'below'>(rule && 'metric' in rule && rule.below !== undefined ? 'below' : 'above')
  const [limit, setLimit] = useState(rule && 'metric' in rule ? String(rule.above ?? rule.below ?? '') : '90')
  const [hostState, setHostState] = useState(rule && 'host' in rule ? rule.host : 'silent')
  const [health, setHealth] = useState(rule && 'health' in rule ? rule.health : 'backups')
  const [level, setLevel] = useState(rule && 'health' in rule ? rule.level : 'down')
  const [service, setService] = useState(rule && 'service' in rule ? rule.service : 'down')
  const [onHosts, setOnHosts] = useState<string[]>(rule && ('metric' in rule || 'host' in rule) ? (rule.hosts ?? []) : [])
  const [onApps, setOnApps] = useState<string[]>(rule && 'service' in rule ? (rule.instances ?? []) : [])
  const [forText, setFor] = useState(rule?.for ?? '')
  const [notify, setNotify] = useState<string[]>(rule?.notify ?? [])
  const [urgent, setUrgent] = useState(rule?.urgent ?? false)
  const [repeat, setRepeat] = useState(rule?.repeat ?? '')
  const { pending, run } = useSave()

  const toggle = (list: string[], set: (l: string[]) => void, v: string) => set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v])

  const save = () => {
    const id = rule?.id ?? (() => {
      const base = slug(name) || 'rule'
      let id = base
      for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`
      return id
    })()
    const common: Record<string, unknown> = {
      id,
      name: name.trim(),
      ...(forText.trim() ? { for: forText.trim() } : {}),
      ...(notify.length ? { notify } : {}),
      ...(urgent ? { urgent: true } : {}),
      ...(repeat.trim() ? { repeat: repeat.trim() } : {}),
    }
    const body: Record<string, unknown> =
      kind === 'metric'
        ? { ...common, metric, [dir]: Number(limit), ...(onHosts.length ? { hosts: onHosts } : {}) }
        : kind === 'host'
          ? { ...common, host: hostState, ...(onHosts.length ? { hosts: onHosts } : {}) }
          : kind === 'health'
            ? { ...common, health, level }
            : { ...common, service, ...(onApps.length ? { instances: onApps } : {}) }
    if (kind === 'metric' && !Number.isFinite(Number(limit))) return void toast.error('The limit must be a number.')
    run(() => saveRule(body, rule?.id), onClose)
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{rule ? `Change "${rule.name}"` : 'Add a rule'}</DialogTitle>
          <DialogDescription>One message when it starts, one when it ends.</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="r-name">Name</FieldLabel>
            <Input id="r-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Disk nearly full" />
          </Field>
          <Field>
            <FieldLabel>Watch</FieldLabel>
            <Select value={kind} onValueChange={(v) => setKind(v as RuleKind)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="metric">A number on a machine</SelectItem>
                <SelectItem value="host">A machine&apos;s state</SelectItem>
                <SelectItem value="health">A health card</SelectItem>
                <SelectItem value="service">Apps going down</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          {kind === 'metric' && (
            <div className="grid grid-cols-3 gap-2">
              <Field>
                <FieldLabel htmlFor="r-metric">Metric</FieldLabel>
                <Input id="r-metric" list="r-metrics" value={metric} onChange={(e) => setMetric(e.target.value)} />
                <datalist id="r-metrics">
                  {METRICS.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </Field>
              <Field>
                <FieldLabel>When</FieldLabel>
                <Select value={dir} onValueChange={(v) => setDir(v as 'above' | 'below')}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="above">over</SelectItem>
                    <SelectItem value="below">under</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor="r-limit">Limit</FieldLabel>
                <Input id="r-limit" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} />
              </Field>
              <FieldDescription className="col-span-3">
                cpu, ram, disk and gpu are percent; temp is °C. Any key a machine reports works too, like custom.ups.charge.
              </FieldDescription>
            </div>
          )}
          {kind === 'host' && (
            <Field>
              <FieldLabel>When a machine is</FieldLabel>
              <Select value={hostState} onValueChange={(v) => setHostState(v as typeof hostState)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="silent">not responding</SelectItem>
                  <SelectItem value="needs-a-look">needing a look</SelectItem>
                  <SelectItem value="not-up">either</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          )}
          {(kind === 'metric' || kind === 'host') && hosts.length > 0 && (
            <Field>
              <FieldLabel>Machines</FieldLabel>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {hosts.map((h) => (
                  <label key={h.id} className="flex min-h-9 items-center gap-2 text-sm">
                    <Checkbox checked={onHosts.includes(h.id)} onCheckedChange={() => toggle(onHosts, setOnHosts, h.id)} />
                    {h.name}
                  </label>
                ))}
              </div>
              <FieldDescription>None ticked: every machine.</FieldDescription>
            </Field>
          )}
          {kind === 'health' && (
            <div className="grid grid-cols-2 gap-2">
              <Field>
                <FieldLabel htmlFor="r-health">Card</FieldLabel>
                <Input id="r-health" list="r-cards" value={health} onChange={(e) => setHealth(e.target.value)} />
                <datalist id="r-cards">
                  {['services', 'backups', 'power', 'mounts'].map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </Field>
              <Field>
                <FieldLabel>Turning</FieldLabel>
                <Select value={level} onValueChange={(v) => setLevel(v as typeof level)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="down">red</SelectItem>
                    <SelectItem value="degraded">yellow or red</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
            </div>
          )}
          {kind === 'service' && (
            <>
              <Field>
                <FieldLabel>When an app is</FieldLabel>
                <Select value={service} onValueChange={(v) => setService(v as typeof service)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="down">down</SelectItem>
                    <SelectItem value="degraded">down or needing a look</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              {instances.length > 0 && (
                <Field>
                  <FieldLabel>Apps</FieldLabel>
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {instances.map((i) => (
                      <label key={i.id} className="flex min-h-9 items-center gap-2 text-sm">
                        <Checkbox checked={onApps.includes(i.id)} onCheckedChange={() => toggle(onApps, setOnApps, i.id)} />
                        {i.name}
                      </label>
                    ))}
                  </div>
                  <FieldDescription>None ticked: every app.</FieldDescription>
                </Field>
              )}
            </>
          )}
          <div className="grid grid-cols-2 gap-2">
            <Field>
              <FieldLabel htmlFor="r-for">Lasting at least</FieldLabel>
              <Input
                id="r-for"
                value={forText}
                onChange={(e) => setFor(e.target.value)}
                placeholder={kind === 'metric' || kind === 'host' ? '5m' : 'at once'}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="r-repeat">Remind every</FieldLabel>
              <Input id="r-repeat" value={repeat} onChange={(e) => setRepeat(e.target.value)} placeholder="default" />
            </Field>
          </div>
          {channels.length > 0 && (
            <Field>
              <FieldLabel>Send to</FieldLabel>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {channels.map((c) => (
                  <label key={c.id} className="flex min-h-9 items-center gap-2 text-sm">
                    <Checkbox checked={notify.includes(c.id)} onCheckedChange={() => toggle(notify, setNotify, c.id)} />
                    {c.name ?? c.id}
                  </label>
                ))}
              </div>
              <FieldDescription>None ticked: every channel.</FieldDescription>
            </Field>
          )}
          <label className="flex min-h-10 items-center gap-2.5 text-sm">
            <Checkbox checked={urgent} onCheckedChange={(v) => setUrgent(v === true)} />
            Urgent: send during quiet hours too
          </label>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={pending || !name.trim()}>
            {pending && <Loader2 className="animate-spin" aria-hidden />} Save rule
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------------------------- channel dialog

function ChannelDialog({ channel, taken, onClose }: { channel: AlertChannel | null; taken: string[]; onClose: () => void }) {
  const [type, setType] = useState<AlertChannel['type']>(channel?.type ?? 'ntfy')
  const [name, setName] = useState(channel?.name ?? '')
  const [ntfy, setNtfy] = useState({
    url: channel?.type === 'ntfy' ? channel.url : 'https://ntfy.sh',
    topic: channel?.type === 'ntfy' ? channel.topic : '',
  })
  const [mail, setMail] = useState({
    host: channel?.type === 'email' ? channel.host : '',
    port: channel?.type === 'email' ? String(channel.port) : '587',
    secure: channel?.type === 'email' ? channel.secure : false,
    username: channel?.type === 'email' ? (channel.username ?? '') : '',
    from: channel?.type === 'email' ? channel.from : '',
    to: channel?.type === 'email' ? channel.to.join(', ') : '',
  })
  const [url, setUrl] = useState(channel?.type === 'webhook' ? channel.url : '')
  /** A new secret value; empty keeps the one already stored. */
  const [secret, setSecret] = useState('')
  const { pending, run } = useSave()

  const existingSecret =
    channel?.type === 'ntfy' ? channel.token?.secret : channel?.type === 'email' ? channel.password?.secret : channel?.type === 'webhook' ? channel.token?.secret : channel?.type === 'discord' ? channel.url.secret : undefined

  const save = () => {
    const id = channel?.id ?? (() => {
      const base = slug(name || type) || type
      let id = base
      for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`
      return id
    })()
    const secretName = existingSecret ?? `alerts_${id.replace(/-/g, '_')}_${type === 'email' ? 'password' : type === 'discord' ? 'webhook' : 'token'}`
    const needsSecret = type === 'discord' || (type === 'email' && !!mail.username) || !!secret || !!existingSecret
    if (type === 'discord' && !secret && !existingSecret) return void toast.error("Paste the Discord channel's webhook URL.")
    const ref = needsSecret && (secret || existingSecret) ? { secret: secretName } : undefined
    const body: Record<string, unknown> = { id, ...(name.trim() ? { name: name.trim() } : {}), type }
    if (type === 'ntfy') Object.assign(body, { url: ntfy.url || 'https://ntfy.sh', topic: ntfy.topic, ...(ref ? { token: ref } : {}) })
    if (type === 'email')
      Object.assign(body, {
        host: mail.host,
        port: Number(mail.port) || 587,
        secure: mail.secure,
        ...(mail.username ? { username: mail.username } : {}),
        ...(ref ? { password: ref } : {}),
        from: mail.from,
        to: mail.to
          .split(/[,\s]+/)
          .map((x) => x.trim())
          .filter(Boolean),
      })
    if (type === 'webhook') Object.assign(body, { url, ...(ref ? { token: ref } : {}) })
    if (type === 'discord') Object.assign(body, { url: { secret: secretName } })
    run(async () => {
      if (secret) {
        const r = await setSecretAction({ name: secretName, value: secret, replace: true })
        if (!r.ok) return { ok: false, error: r.error ?? "Couldn't store the secret." }
      }
      return saveChannel(body, channel?.id)
    }, onClose)
  }

  const secretLabel = type === 'email' ? 'Password' : type === 'discord' ? 'Webhook URL' : 'Token (optional)'
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{channel ? `Change "${channel.name ?? channel.id}"` : 'Add a channel'}</DialogTitle>
          <DialogDescription>Secrets are stored encrypted; alerts.yaml only names them.</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <div className="grid grid-cols-2 gap-2">
            <Field>
              <FieldLabel htmlFor="c-name">Name</FieldLabel>
              <Input id="c-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="My phone" />
            </Field>
            <Field>
              <FieldLabel>Type</FieldLabel>
              <Select value={type} onValueChange={(v) => setType(v as AlertChannel['type'])} disabled={!!channel}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ntfy">ntfy</SelectItem>
                  <SelectItem value="email">Email</SelectItem>
                  <SelectItem value="discord">Discord</SelectItem>
                  <SelectItem value="webhook">Webhook</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>
          {type === 'ntfy' && (
            <>
              <Field>
                <FieldLabel htmlFor="c-topic">Topic</FieldLabel>
                <Input id="c-topic" value={ntfy.topic} onChange={(e) => setNtfy({ ...ntfy, topic: e.target.value })} className="font-mono" />
                <FieldDescription>Hard to guess on the public server: anyone with the topic can read it.</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="c-url">Server</FieldLabel>
                <Input id="c-url" value={ntfy.url} onChange={(e) => setNtfy({ ...ntfy, url: e.target.value })} />
              </Field>
            </>
          )}
          {type === 'email' && (
            <div className="grid grid-cols-2 gap-2">
              <Field>
                <FieldLabel htmlFor="c-host">Mail server</FieldLabel>
                <Input id="c-host" value={mail.host} onChange={(e) => setMail({ ...mail, host: e.target.value })} />
              </Field>
              <Field>
                <FieldLabel htmlFor="c-port">Port</FieldLabel>
                <Input id="c-port" inputMode="numeric" value={mail.port} onChange={(e) => setMail({ ...mail, port: e.target.value })} />
              </Field>
              <Field>
                <FieldLabel htmlFor="c-user">Username</FieldLabel>
                <Input id="c-user" value={mail.username} onChange={(e) => setMail({ ...mail, username: e.target.value })} />
              </Field>
              <Field>
                <FieldLabel htmlFor="c-from">From</FieldLabel>
                <Input id="c-from" value={mail.from} onChange={(e) => setMail({ ...mail, from: e.target.value })} />
              </Field>
              <Field className="col-span-2">
                <FieldLabel htmlFor="c-to">To</FieldLabel>
                <Input id="c-to" value={mail.to} onChange={(e) => setMail({ ...mail, to: e.target.value })} placeholder="you@example.home, someone@example.home" />
              </Field>
              <label className="col-span-2 flex min-h-9 items-center gap-2 text-sm">
                <Checkbox checked={mail.secure} onCheckedChange={(v) => setMail({ ...mail, secure: v === true })} />
                TLS from the start (port 465)
              </label>
            </div>
          )}
          {type === 'webhook' && (
            <Field>
              <FieldLabel htmlFor="c-hook">URL</FieldLabel>
              <Input id="c-hook" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://hooks.example.home/portalgoo" />
            </Field>
          )}
          <Field>
            <FieldLabel htmlFor="c-secret">{secretLabel}</FieldLabel>
            <Input id="c-secret" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />
            {existingSecret && <FieldDescription>Stored as {existingSecret}. Leave empty to keep it.</FieldDescription>}
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={pending}>
            {pending && <Loader2 className="animate-spin" aria-hidden />} Save channel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
