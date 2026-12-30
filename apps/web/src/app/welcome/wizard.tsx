'use client'

import { Check, Loader2, Search, Upload } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { sendTest } from '@/app/settings/alerts/actions'
import { createHostToken } from '@/app/settings/hosts/actions'
import { addHost } from '@/app/settings/hosts/host-actions'
import { ConnectPanel, CopyBlock, type NewToken } from '@/app/settings/hosts/hosts-manager'
import { IntegrationForm, type IntegrationFormProps } from '@/app/settings/integrations/integration-form'
import { setSecretAction } from '@/app/settings/secrets/actions'
import { ConfigIcon } from '@/components/icon'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import {
  addTileFor,
  applyImport,
  dismissWizard,
  goToStep,
  previewImport,
  saveAlerts,
  saveBasics,
  saveHealthRow,
  wizardIntegrationProps,
  type ChannelInput,
  type ImportPreview,
} from './actions'
import { HEALTH_CARDS, IMPORT_FILES, STARTER_RULES, STEPS, type ImportFiles, type Step } from './steps'

const TITLES: Record<Step, string> = {
  basics: 'Basics',
  import: 'Import',
  machines: 'Machines',
  apps: 'Apps',
  health: 'Health row',
  alerts: 'Alerts',
  done: 'Done',
}

interface WizardProps {
  initialStep: Step
  completed: Step[]
  writable: boolean
  configDir: string
  publicUrl: string
  basics: { title: string; theme: string; publicView: boolean; themes: { id: string; name: string }[] }
  hosts: { id: string; name: string; agent: boolean }[]
  hostsHash: string | null
  integrations: { id: string; name: string; type: string }[]
  types: { type: string; name: string; icon: string; category: string }[]
  health: string[]
  hasHealth: boolean
  alertChannels: { id: string; type: string }[]
  /** A hard-to-guess ntfy topic, made on the server so it's the same after hydration. */
  suggestedTopic: string
}

/** Each step renders its own body and gets `next(completed)` to move on. */
interface StepProps {
  next: (completed: boolean) => void
  busy: boolean
  setBusy: (b: boolean) => void
}

const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)

export function Wizard(props: WizardProps) {
  const router = useRouter()
  const [step, setStep] = useState<Step>(STEPS.includes(props.initialStep) ? props.initialStep : 'basics')
  const [completed, setCompleted] = useState<Step[]>(props.completed)
  const [busy, setBusy] = useState(false)
  const index = STEPS.indexOf(step)

  const move = useCallback(
    async (to: Step, done: boolean) => {
      const s = await goToStep(to, done ? step : undefined)
      setCompleted(s.completed)
      setStep(to)
      router.refresh()
      window.scrollTo({ top: 0 })
    },
    [step, router],
  )
  const next = (done: boolean) => void move(STEPS[Math.min(index + 1, STEPS.length - 1)]!, done)

  const stepProps: StepProps = { next, busy, setBusy }
  return (
    <div className="mx-auto grid min-h-dvh max-w-5xl gap-8 px-4 py-8 md:grid-cols-[13rem_1fr] md:py-12">
      <nav aria-label="Setup steps" className="min-w-0 space-y-4">
        <div>
          <p className="font-heading text-lg font-medium">Set up Portalgoo</p>
          <p className="text-muted-foreground text-sm">
            Step {Math.min(index + 1, STEPS.length - 1)} of {STEPS.length - 1}
          </p>
        </div>
        <ol className="flex gap-1 overflow-x-auto md:flex-col">
          {STEPS.filter((s) => s !== 'done').map((s, i) => {
            const isDone = completed.includes(s)
            const current = s === step
            return (
              <li key={s}>
                <button
                  type="button"
                  onClick={() => void move(s, false)}
                  aria-current={current ? 'step' : undefined}
                  className={cn(
                    'hover:bg-accent flex min-h-10 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-sm whitespace-nowrap',
                    current && 'bg-accent font-medium',
                  )}
                >
                  <span
                    className={cn(
                      'flex size-5 shrink-0 items-center justify-center rounded-full border text-[11px]',
                      isDone && 'bg-primary text-primary-foreground border-primary',
                      current && !isDone && 'border-foreground',
                    )}
                    aria-hidden
                  >
                    {isDone ? <Check className="size-3" /> : i + 1}
                  </span>
                  {TITLES[s]}
                  {isDone && <span className="sr-only">(done)</span>}
                </button>
              </li>
            )
          })}
        </ol>
        <form
          action={async () => {
            await dismissWizard()
            router.push('/')
          }}
        >
          <Button type="submit" variant="link" className="text-muted-foreground h-auto px-2.5 text-xs">
            Leave setup for now
          </Button>
        </form>
      </nav>

      <main className="min-w-0 space-y-6">
        {!props.writable && step !== 'done' && (
          <Alert>
            <AlertDescription>
              The config folder ({props.configDir}) is read-only, so setup can&apos;t save here. Edit the config files where they
              come from, or skip to the end.
            </AlertDescription>
          </Alert>
        )}
        {step === 'basics' && <BasicsStep {...stepProps} basics={props.basics} />}
        {step === 'import' && <ImportStep {...stepProps} />}
        {step === 'machines' && <MachinesStep {...stepProps} hosts={props.hosts} hash={props.hostsHash} />}
        {step === 'apps' && <AppsStep {...stepProps} integrations={props.integrations} types={props.types} />}
        {step === 'health' && <HealthStep {...stepProps} current={props.health} has={props.hasHealth} />}
        {step === 'alerts' && <AlertsStep {...stepProps} channels={props.alertChannels} topic={props.suggestedTopic} />}
        {step === 'done' && <DoneStep completed={completed} />}

        {step !== 'done' && (
          <div className="flex flex-wrap items-center gap-2 border-t pt-4">
            {index > 0 && (
              <Button type="button" variant="ghost" onClick={() => void move(STEPS[index - 1]!, false)} disabled={busy}>
                Back
              </Button>
            )}
            <Button type="button" variant="ghost" className="ml-auto" onClick={() => next(false)} disabled={busy}>
              Skip this step
            </Button>
          </div>
        )}
      </main>
    </div>
  )
}

function StepHeader({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <header className="space-y-1.5">
      <h1 className="font-heading text-2xl font-medium">{title}</h1>
      {children && <div className="text-muted-foreground max-w-prose text-sm">{children}</div>}
    </header>
  )
}

// ---------------------------------------------------------------------------------------------- basics

function BasicsStep({ next, busy, setBusy, basics }: StepProps & { basics: WizardProps['basics'] }) {
  const [title, setTitle] = useState(basics.title)
  const [theme, setTheme] = useState(basics.theme)
  const [publicView, setPublicView] = useState(basics.publicView)
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    setBusy(true)
    const r = await saveBasics({ title, theme, publicView })
    setBusy(false)
    if (!r.ok) return setError(r.error)
    next(true)
  }
  return (
    <section className="space-y-6">
      <StepHeader title="Name your dashboard">
        A few choices that are easy to change later in Settings.
      </StepHeader>
      <FieldGroup className="max-w-md">
        <Field>
          <FieldLabel htmlFor="w-title">Title</FieldLabel>
          <Input id="w-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} />
          <FieldDescription>Shown in the header and the browser tab.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel>Theme</FieldLabel>
          <RadioGroup value={theme} onValueChange={setTheme} className="gap-1.5">
            {basics.themes.map((t) => (
              <label key={t.id} className="hover:bg-accent flex min-h-10 cursor-pointer items-center gap-2.5 rounded-md px-2 text-sm">
                <RadioGroupItem value={t.id} />
                {t.name}
              </label>
            ))}
          </RadioGroup>
          <FieldDescription>More themes can be added later in Settings, Theme.</FieldDescription>
        </Field>
        <label className="flex min-h-10 cursor-pointer items-start gap-3 text-sm">
          <Switch checked={publicView} onCheckedChange={setPublicView} className="mt-0.5" />
          <span>
            <span className="font-medium">Anyone on the network can view the dashboard</span>
            <span className="text-muted-foreground block text-xs">
              Off: everyone signs in. Settings always need an admin.
            </span>
          </span>
        </label>
      </FieldGroup>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <Button onClick={save} disabled={busy}>
        {busy && <Loader2 className="animate-spin" aria-hidden />} Save and continue
      </Button>
    </section>
  )
}

// ---------------------------------------------------------------------------------------------- import

function ImportStep({ next, busy, setBusy }: StepProps) {
  const [files, setFiles] = useState<ImportFiles>({})
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [replace, setReplace] = useState(false)
  const [applied, setApplied] = useState(false)
  const [values, setValues] = useState<Record<string, string>>({})
  const [, start] = useTransition()

  const set = (name: (typeof IMPORT_FILES)[number], text: string) => {
    setFiles((f) => ({ ...f, [name]: text }))
    setPreview(null)
  }
  const run = () =>
    start(async () => {
      setBusy(true)
      setPreview(await previewImport(files))
      setBusy(false)
    })
  const apply = () =>
    start(async () => {
      setBusy(true)
      const r = await applyImport(files, replace)
      setBusy(false)
      if (!r.ok) return void toast.error(r.error)
      toast.success(r.message ?? 'Imported.')
      setApplied(true)
    })
  const saveSecrets = () =>
    start(async () => {
      setBusy(true)
      for (const [name, value] of Object.entries(values))
        if (value.trim()) {
          const r = await setSecretAction({ name, value: value.trim(), replace: true })
          if (!r.ok) {
            setBusy(false)
            return void toast.error(r.error ?? `Couldn't save ${name}.`)
          }
        }
      setBusy(false)
      next(true)
    })

  return (
    <section className="space-y-6">
      <StepHeader title="Coming from Homepage?">
        Paste or upload Homepage&apos;s config files and Portalgoo turns them into groups, tiles and integrations, with the
        same fields where it can. Nothing is written until you say so. Not using Homepage? Skip this step.
      </StepHeader>
      {!applied && (
        <div className="grid gap-4 sm:grid-cols-2">
          {IMPORT_FILES.map((name) => (
            <Field key={name}>
              <div className="flex items-center justify-between gap-2">
                <FieldLabel htmlFor={`w-${name}`}>
                  {name}
                  {name !== 'services.yaml' && <span className="text-muted-foreground font-normal"> (optional)</span>}
                </FieldLabel>
                <label className="text-muted-foreground hover:text-foreground inline-flex min-h-8 cursor-pointer items-center gap-1 text-xs">
                  <Upload className="size-3.5" aria-hidden /> Upload
                  <input
                    type="file"
                    accept=".yaml,.yml,text/yaml"
                    className="sr-only"
                    onChange={async (e) => {
                      const f = e.target.files?.[0]
                      if (f) set(name, await f.text())
                    }}
                  />
                </label>
              </div>
              <Textarea
                id={`w-${name}`}
                value={files[name] ?? ''}
                onChange={(e) => set(name, e.target.value)}
                className="h-32 font-mono text-xs"
                spellCheck={false}
              />
            </Field>
          ))}
        </div>
      )}
      {!applied && (
        <Button onClick={run} disabled={busy || !files['services.yaml']?.trim()} variant="outline">
          {busy && !preview && <Loader2 className="animate-spin" aria-hidden />} Preview the import
        </Button>
      )}
      {preview && !preview.ok && (
        <p role="alert" className="text-destructive text-sm">
          {preview.error}
        </p>
      )}
      {preview?.ok && !applied && (
        <div className="space-y-3 rounded-xl border p-4 text-sm" aria-live="polite">
          <p className="font-medium">
            {preview.tiles} tile{preview.tiles === 1 ? '' : 's'} in {preview.groups} group{preview.groups === 1 ? '' : 's'},{' '}
            {preview.integrations} with live numbers.
          </p>
          {preview.report.length > 0 && (
            <ul className="text-muted-foreground list-disc space-y-1 pl-5">
              {preview.report.slice(0, 12).map((r) => (
                <li key={r}>{r}</li>
              ))}
              {preview.report.length > 12 && <li>and {preview.report.length - 12} more notes</li>}
            </ul>
          )}
          {preview.problems.length > 0 && (
            <p className="text-destructive">Problems to fix first: {preview.problems.slice(0, 3).join('; ')}</p>
          )}
          {preview.replaces && (
            <label className="flex min-h-10 cursor-pointer items-center gap-2.5">
              <Checkbox checked={replace} onCheckedChange={(c) => setReplace(c === true)} />
              Replace the tiles and integrations already on this dashboard
            </label>
          )}
          <Button onClick={apply} disabled={busy || preview.problems.length > 0 || (preview.replaces && !replace)}>
            Import it
          </Button>
        </div>
      )}
      {applied && preview?.ok && (
        <div className="space-y-4">
          <p className="flex items-center gap-2 text-sm">
            <Check className="text-status-up size-4" aria-hidden /> Imported. Your tiles are on the dashboard.
          </p>
          {preview.secrets.length > 0 ? (
            <div className="space-y-3">
              <p className="text-sm">
                These keys and passwords weren&apos;t copied (Portalgoo never reads them out of Homepage&apos;s files). Enter
                them now, or later in Settings, Keys and passwords. Each is stored encrypted.
              </p>
              <FieldGroup className="max-w-md">
                {preview.secrets.map((s) => (
                  <Field key={s.name}>
                    <FieldLabel htmlFor={`w-s-${s.name}`} className="font-mono text-xs">
                      {s.name}
                    </FieldLabel>
                    <Input
                      id={`w-s-${s.name}`}
                      type="password"
                      autoComplete="off"
                      value={values[s.name] ?? ''}
                      onChange={(e) => setValues((v) => ({ ...v, [s.name]: e.target.value }))}
                    />
                    <FieldDescription>Used by {s.usedBy.join(', ')}.</FieldDescription>
                  </Field>
                ))}
              </FieldGroup>
              <Button onClick={saveSecrets} disabled={busy}>
                Save and continue
              </Button>
            </div>
          ) : (
            <Button onClick={() => next(true)}>Continue</Button>
          )}
        </div>
      )}
    </section>
  )
}

// ---------------------------------------------------------------------------------------------- machines

function MachinesStep({
  next,
  busy,
  setBusy,
  hosts,
  hash,
}: StepProps & { hosts: WizardProps['hosts']; hash: string | null }) {
  const router = useRouter()
  const [name, setName] = useState('')
  const [role, setRole] = useState('')
  const [mode, setMode] = useState<'agent' | 'ping'>('agent')
  const [ping, setPing] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [token, setToken] = useState<NewToken | null>(null)
  const [connected, setConnected] = useState(false)
  const onConnected = useCallback(() => setConnected(true), [])

  const add = async () => {
    setError(null)
    setBusy(true)
    const id = slugify(name)
    const r = await addHost({ id, name, role, agent: mode === 'agent', ...(mode === 'ping' ? { ping } : {}) }, hash)
    if (!r.ok) {
      setBusy(false)
      return setError(r.error)
    }
    router.refresh()
    if (mode === 'agent') {
      const t = await createHostToken(r.id)
      if (!t.ok) {
        setBusy(false)
        return setError(t.error)
      }
      setToken({ hostId: r.id, hostName: name, id: t.id, token: t.token, config: t.config, install: t.install })
    } else toast.success(r.message)
    setBusy(false)
    setName('')
    setRole('')
    setPing('')
    setConnected(false)
  }

  return (
    <section className="space-y-6">
      <StepHeader title="Add your machines">
        Install the small agent on each server, NAS or Mac to see its CPU, memory, disks, containers and a year of
        history. Routers and printers can be watched by ping alone.
      </StepHeader>
      {hosts.length > 0 && (
        <ul className="flex flex-wrap gap-2 text-sm">
          {hosts.map((h) => (
            <li key={h.id} className="bg-muted rounded-full px-3 py-1">
              {h.name}
              <span className="text-muted-foreground"> · {h.agent ? 'agent' : 'ping'}</span>
            </li>
          ))}
        </ul>
      )}
      {token ? (
        <div className="space-y-4">
          <h2 className="font-medium">Connect {token.hostName}</h2>
          <p className="text-muted-foreground text-sm">
            Run one of these on {token.hostName}. The token is shown once; Portalgoo keeps only a fingerprint.
          </p>
          <ConnectPanel token={token} onConnected={onConnected} />
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setToken(null)}>
              Add another machine
            </Button>
            <Button onClick={() => next(true)}>{connected ? 'Continue' : 'Continue without waiting'}</Button>
          </div>
        </div>
      ) : (
        <form
          className="max-w-md space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            void add()
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="w-host">Name</FieldLabel>
              <Input id="w-host" value={name} onChange={(e) => setName(e.target.value)} placeholder="Media server" required />
            </Field>
            <Field>
              <FieldLabel htmlFor="w-role">
                Role <span className="text-muted-foreground font-normal">(optional)</span>
              </FieldLabel>
              <Input id="w-role" value={role} onChange={(e) => setRole(e.target.value)} placeholder="Docker host" />
            </Field>
            <RadioGroup value={mode} onValueChange={(v) => setMode(v as 'agent' | 'ping')} className="gap-1.5">
              <label className="hover:bg-accent flex min-h-10 cursor-pointer items-start gap-2.5 rounded-md p-2 text-sm">
                <RadioGroupItem value="agent" className="mt-0.5" />
                <span>
                  <span className="font-medium">With the agent</span>
                  <span className="text-muted-foreground block text-xs">Linux, macOS, Windows, or a Docker container.</span>
                </span>
              </label>
              <label className="hover:bg-accent flex min-h-10 cursor-pointer items-start gap-2.5 rounded-md p-2 text-sm">
                <RadioGroupItem value="ping" className="mt-0.5" />
                <span>
                  <span className="font-medium">By ping only</span>
                  <span className="text-muted-foreground block text-xs">Up or down, nothing else.</span>
                </span>
              </label>
            </RadioGroup>
            {mode === 'ping' && (
              <Field>
                <FieldLabel htmlFor="w-ping">Address to ping</FieldLabel>
                <Input id="w-ping" value={ping} onChange={(e) => setPing(e.target.value)} placeholder="192.168.1.1" />
              </Field>
            )}
          </FieldGroup>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || !name.trim()}>
              {busy && <Loader2 className="animate-spin" aria-hidden />} Add machine
            </Button>
            {hosts.length > 0 && (
              <Button type="button" variant="outline" onClick={() => next(true)}>
                Continue
              </Button>
            )}
          </div>
        </form>
      )}
    </section>
  )
}

// ---------------------------------------------------------------------------------------------- apps

function AppsStep({
  next,
  integrations,
  types,
}: StepProps & { integrations: WizardProps['integrations']; types: WizardProps['types'] }) {
  const router = useRouter()
  const [q, setQ] = useState('')
  const [form, setForm] = useState<IntegrationFormProps | null>(null)
  const [loading, start] = useTransition()
  const shown = types.filter((t) => !q || `${t.name} ${t.type}`.toLowerCase().includes(q.toLowerCase()))
  const open = (type: string) =>
    start(async () => {
      const p = await wizardIntegrationProps(type)
      if (!p) return void toast.error('That integration is gone; reload the page.')
      setForm(p)
    })

  if (form)
    return (
      <IntegrationForm
        {...form}
        embedded={{
          onSaved: async (id) => {
            const r = await addTileFor(id)
            if (!r.ok) toast.error(r.error)
            setForm(null)
            router.refresh()
          },
          onCancel: () => setForm(null),
        }}
      />
    )

  return (
    <section className="space-y-6">
      <StepHeader title="Connect your apps">
        Pick an app to show its live numbers on a tile: a URL and a key, then Test connection. Each one you add gets a
        tile in an &quot;Apps&quot; group, which you can rename and rearrange later.
      </StepHeader>
      {integrations.length > 0 && (
        <ul className="flex flex-wrap gap-2 text-sm">
          {integrations.map((i) => (
            <li key={i.id} className="bg-muted flex items-center gap-1.5 rounded-full px-3 py-1">
              <Check className="text-status-up size-3.5" aria-hidden /> {i.name}
            </li>
          ))}
        </ul>
      )}
      <div className="relative max-w-sm">
        <Search className="text-muted-foreground absolute top-1/2 left-2.5 size-4 -translate-y-1/2" aria-hidden />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search apps" className="pl-8" aria-label="Search apps" />
      </div>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {shown.map((t) => (
          <li key={t.type}>
            <button
              type="button"
              onClick={() => open(t.type)}
              disabled={loading}
              className="hover:border-foreground/25 hover:bg-accent/40 flex min-h-12 w-full items-center gap-2.5 rounded-lg border p-2.5 text-left text-sm"
            >
              <ConfigIcon name={t.icon} fallback={t.name} className="size-5 shrink-0" />
              <span className="truncate">{t.name}</span>
            </button>
          </li>
        ))}
      </ul>
      <details className="max-w-prose text-sm">
        <summary className="cursor-pointer font-medium">Running apps in Docker? Let them add themselves</summary>
        <div className="text-muted-foreground mt-2 space-y-2">
          <p>
            With the agent on the Docker host, any container with portalgoo.* labels becomes a tile within a minute. For
            example:
          </p>
          <CopyBlock
            label="Example labels"
            text={`labels:\n  portalgoo.group: Media\n  portalgoo.name: Jellyfin\n  portalgoo.href: https://jellyfin.example.home\n  portalgoo.type: jellyfin\n  portalgoo.url: http://jellyfin:8096\n  portalgoo.secret: jellyfin_key`}
          />
        </div>
      </details>
      <Button onClick={() => next(integrations.length > 0)}>Continue</Button>
    </section>
  )
}

// ---------------------------------------------------------------------------------------------- health

const CARD_WORDS: Record<(typeof HEALTH_CARDS)[number], { name: string; words: string }> = {
  services: { name: 'Services', words: 'Every app and check: "All 12 up", or which are down.' },
  backups: { name: 'Backups', words: 'Backup jobs the agents report, late or failed.' },
  power: { name: 'Power', words: 'Laptops and UPSes on battery; a power cut when they all are.' },
  mounts: { name: 'Disks', words: 'Disks filling up or missing, failing drives and degraded RAID.' },
}

function HealthStep({ next, busy, setBusy, current, has }: StepProps & { current: string[]; has: boolean }) {
  const [cards, setCards] = useState<string[]>(current.length ? current : ['services', 'mounts', 'backups'])
  const save = async () => {
    setBusy(true)
    const r = await saveHealthRow(cards)
    setBusy(false)
    if (!r.ok) return void toast.error(r.error)
    next(true)
  }
  return (
    <section className="space-y-6">
      <StepHeader title="Is anything wrong?">
        The health row sits at the top of the dashboard and answers in plain words, turning yellow or red when
        something needs you. Machines asleep on purpose never count against it.
        {has && ' You already have one; this changes its cards.'}
      </StepHeader>
      <ul className="max-w-lg space-y-2">
        {HEALTH_CARDS.map((c) => (
          <li key={c}>
            <label className="hover:bg-accent flex min-h-12 cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm">
              <Checkbox
                checked={cards.includes(c)}
                onCheckedChange={(v) => setCards((x) => (v === true ? [...x, c] : x.filter((y) => y !== c)))}
                className="mt-0.5"
              />
              <span>
                <span className="font-medium">{CARD_WORDS[c].name}</span>
                <span className="text-muted-foreground block text-xs">{CARD_WORDS[c].words}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <Button onClick={save} disabled={busy || !cards.length}>
        {busy && <Loader2 className="animate-spin" aria-hidden />} Add the health row
      </Button>
    </section>
  )
}

// ---------------------------------------------------------------------------------------------- alerts

function AlertsStep({
  next,
  busy,
  setBusy,
  channels,
  topic: suggested,
}: StepProps & { channels: WizardProps['alertChannels']; topic: string }) {
  const [type, setType] = useState<ChannelInput['type']>('ntfy')
  const [topic, setTopic] = useState(suggested)
  const [ntfyUrl, setNtfyUrl] = useState('https://ntfy.sh')
  const [mail, setMail] = useState({ host: '', port: '587', username: '', password: '', from: '', to: '' })
  const [discord, setDiscord] = useState('')
  const [hook, setHook] = useState('')
  const [rules, setRules] = useState<string[]>(STARTER_RULES.map((r) => r.id))
  const [quiet, setQuiet] = useState('')
  const [saved, setSaved] = useState(channels.some((c) => c.id === 'main'))

  const save = async () => {
    setBusy(true)
    try {
      if (type === 'email' && mail.password) {
        const r = await setSecretAction({ name: 'alerts_smtp_password', value: mail.password, replace: true })
        if (!r.ok) return void toast.error(r.error ?? "Couldn't save the password.")
      }
      if (type === 'discord') {
        if (!/^https:\/\//.test(discord)) return void toast.error("Paste the Discord channel's webhook URL.")
        const r = await setSecretAction({ name: 'alerts_discord_webhook', value: discord, replace: true })
        if (!r.ok) return void toast.error(r.error ?? "Couldn't save the webhook URL.")
      }
      const channel: ChannelInput =
        type === 'ntfy'
          ? { type, url: ntfyUrl, topic }
          : type === 'email'
            ? { type, host: mail.host, port: Number(mail.port), username: mail.username, from: mail.from, to: mail.to }
            : type === 'discord'
              ? { type }
              : { type, url: hook }
      const r = await saveAlerts(channel, rules, quiet.trim())
      if (!r.ok) return void toast.error(r.error)
      setSaved(true)
      toast.success('Alerts saved.')
    } finally {
      setBusy(false)
    }
  }
  const test = async () => {
    setBusy(true)
    const r = await sendTest('main')
    setBusy(false)
    if (r.ok) toast.success(r.message)
    else toast.error(r.error)
  }

  return (
    <section className="space-y-6">
      <StepHeader title="Hear about problems">
        One message when something goes wrong and one when it&apos;s fine again, never one per check. Pick where they
        go and which rules to start with; more can be added later in Settings, Alerts.
      </StepHeader>
      <FieldGroup className="max-w-lg">
        <Field>
          <FieldLabel>Send alerts to</FieldLabel>
          <RadioGroup value={type} onValueChange={(v) => setType(v as ChannelInput['type'])} className="grid gap-1.5 sm:grid-cols-2">
            {(
              [
                ['ntfy', 'ntfy', 'Push to your phone, no account needed'],
                ['email', 'Email', 'Through your mail server'],
                ['discord', 'Discord', 'A channel webhook'],
                ['webhook', 'Webhook', 'JSON to any URL'],
              ] as const
            ).map(([v, label, words]) => (
              <label key={v} className="hover:bg-accent flex min-h-12 cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 text-sm">
                <RadioGroupItem value={v} className="mt-0.5" />
                <span>
                  <span className="font-medium">{label}</span>
                  <span className="text-muted-foreground block text-xs">{words}</span>
                </span>
              </label>
            ))}
          </RadioGroup>
        </Field>
        {type === 'ntfy' && (
          <>
            <Field>
              <FieldLabel htmlFor="w-topic">Topic</FieldLabel>
              <Input id="w-topic" value={topic} onChange={(e) => setTopic(e.target.value)} className="font-mono" />
              <FieldDescription>
                Subscribe to it in the ntfy app. On the public server anyone who guesses the topic can read it, so keep
                it hard to guess.
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="w-ntfy">Server</FieldLabel>
              <Input id="w-ntfy" value={ntfyUrl} onChange={(e) => setNtfyUrl(e.target.value)} />
            </Field>
          </>
        )}
        {type === 'email' && (
          <div className="grid gap-3 sm:grid-cols-2">
            {(
              [
                ['host', 'Mail server', 'smtp.example.home'],
                ['port', 'Port', '587'],
                ['username', 'Username (optional)', ''],
                ['password', 'Password', ''],
                ['from', 'From', 'portalgoo@example.home'],
                ['to', 'To', 'you@example.home'],
              ] as const
            ).map(([k, label, ph]) => (
              <Field key={k}>
                <FieldLabel htmlFor={`w-mail-${k}`}>{label}</FieldLabel>
                <Input
                  id={`w-mail-${k}`}
                  type={k === 'password' ? 'password' : 'text'}
                  autoComplete="off"
                  value={mail[k]}
                  placeholder={ph}
                  onChange={(e) => setMail((m) => ({ ...m, [k]: e.target.value }))}
                />
              </Field>
            ))}
          </div>
        )}
        {type === 'discord' && (
          <Field>
            <FieldLabel htmlFor="w-discord">Webhook URL</FieldLabel>
            <Input id="w-discord" type="password" autoComplete="off" value={discord} onChange={(e) => setDiscord(e.target.value)} />
            <FieldDescription>Channel settings, Integrations, Webhooks. Stored as a secret.</FieldDescription>
          </Field>
        )}
        {type === 'webhook' && (
          <Field>
            <FieldLabel htmlFor="w-hook">URL</FieldLabel>
            <Input id="w-hook" value={hook} onChange={(e) => setHook(e.target.value)} placeholder="https://hooks.example.home/portalgoo" />
          </Field>
        )}
        <Field>
          <FieldLabel>Start with these rules</FieldLabel>
          <ul className="space-y-1.5">
            {STARTER_RULES.map((r) => (
              <li key={r.id}>
                <label className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm">
                  <Checkbox
                    checked={rules.includes(r.id)}
                    onCheckedChange={(v) => setRules((x) => (v === true ? [...x, r.id] : x.filter((y) => y !== r.id)))}
                  />
                  {r.name}
                </label>
              </li>
            ))}
          </ul>
        </Field>
        <Field>
          <FieldLabel htmlFor="w-quiet">
            Quiet hours <span className="text-muted-foreground font-normal">(optional)</span>
          </FieldLabel>
          <Input id="w-quiet" value={quiet} onChange={(e) => setQuiet(e.target.value)} placeholder="23:00-07:00" />
          <FieldDescription>Only urgent alerts (a machine not responding) are sent then.</FieldDescription>
        </Field>
      </FieldGroup>
      <div className="flex flex-wrap gap-2">
        <Button onClick={save} disabled={busy}>
          {busy && <Loader2 className="animate-spin" aria-hidden />} Save alerts
        </Button>
        {saved && (
          <>
            <Button variant="outline" onClick={test} disabled={busy}>
              Send a test
            </Button>
            <Button variant="outline" onClick={() => next(true)} disabled={busy}>
              Continue
            </Button>
          </>
        )}
      </div>
    </section>
  )
}

// ---------------------------------------------------------------------------------------------- done

function DoneStep({ completed }: { completed: Step[] }) {
  const skipped = STEPS.filter((s) => s !== 'done' && !completed.includes(s))
  return (
    <section className="space-y-6">
      <StepHeader title="You're set up">
        Everything you chose is in the YAML files in the config folder, so it can live in git. Change any of it in
        Settings.
      </StepHeader>
      {skipped.length > 0 && (
        <p className="text-sm">
          Skipped: {skipped.map((s) => TITLES[s]).join(', ')}. Pick up where you left off any time at{' '}
          <Link href="/welcome" className="underline underline-offset-4">
            /welcome
          </Link>
          .
        </p>
      )}
      <ul className="text-muted-foreground list-disc space-y-1 pl-5 text-sm">
        <li>Press / anywhere to ask the homelab: a host, an app, &quot;down&quot;, &quot;disk &gt;80&quot;.</li>
        <li>Edit mode (account menu) drags groups and tiles around.</li>
        <li>Want a public status page with uptime history? Turn on statusPage in portalgoo.yaml.</li>
      </ul>
      <Button asChild>
        <Link href="/">Open the dashboard</Link>
      </Button>
    </section>
  )
}
