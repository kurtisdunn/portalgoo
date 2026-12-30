'use client'

/**
 * The add/edit form for one integration, generated from its options schema (lib/schema-form.ts). Secrets are typed
 * here, sent once to the server and stored encrypted; they're never sent back, so the field shows whether one is set.
 */
import { ArrowLeft, CircleCheck, CircleX, ExternalLink, Loader2 } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { Controller, useForm, type Resolver } from 'react-hook-form'
import { toast } from 'sonner'
import { ConfigIcon } from '@/components/icon'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { fromFormValues, type FormField, type FormValues } from '@/lib/schema-form'
import { deleteIntegration, saveIntegration, testConnection, type IntegrationInput } from './actions'

export interface IntegrationFormProps {
  type: string
  typeName: string
  icon: string
  docsUrl?: string
  fields: FormField[]
  values: FormValues
  secretState: Record<string, { name?: string; status: 'missing' | 'environment' | 'database'; changed?: string }>
  instance?: { id: string; name: string; host: string }
  hosts: Array<{ id: string; name: string }>
  takenIds: string[]
  expectedHash: string | null
  writable: boolean
  configDir: string
  /** Inside the setup wizard: no back link, and saving or cancelling hands back instead of navigating. */
  embedded?: { onSaved: (id: string, name: string) => void; onCancel: () => void }
}

interface Values {
  id: string
  name: string
  host: string
  opts: FormValues
  secrets: Record<string, string>
}

const NO_HOST = '__none__'
const ID = /^[a-z0-9][a-z0-9-]*$/

function suggestId(type: string, taken: string[]) {
  if (!taken.includes(type)) return type
  for (let i = 2; ; i++) if (!taken.includes(`${type}-${i}`)) return `${type}-${i}`
}

export function IntegrationForm(props: IntegrationFormProps) {
  const { fields, instance, writable } = props
  const router = useRouter()
  const editing = !!instance
  const [saving, startSave] = useTransition()
  const [testing, startTest] = useTransition()
  const [tested, setTested] = useState<{ ok: boolean; message: string } | null>(null)
  const [formError, setFormError] = useState<string | null>(null)

  const resolver: Resolver<Values> = async (values) => {
    const errors: Record<string, { type: string; message: string }> = {}
    if (!editing) {
      if (!ID.test(values.id))
        errors.id = { type: 'pattern', message: 'Use lower-case letters, digits and dashes, like my-sonarr.' }
      else if (props.takenIds.includes(values.id))
        errors.id = { type: 'taken', message: `There's already an integration called "${values.id}".` }
    }
    const r = fromFormValues(fields, values.opts)
    const opts: Record<string, { type: string; message: string }> = {}
    for (const [k, m] of Object.entries(r.errors)) opts[k] = { type: 'invalid', message: m }
    const secrets: Record<string, { type: string; message: string }> = {}
    for (const f of fields)
      if (f.kind === 'secret' && f.required && props.secretState[f.key]?.status === 'missing' && !values.secrets[f.key])
        secrets[f.key] = { type: 'required', message: `${f.label} is required.` }
    const all = {
      ...errors,
      ...(Object.keys(opts).length ? { opts } : {}),
      ...(Object.keys(secrets).length ? { secrets } : {}),
    }
    return Object.keys(all).length ? { values: {}, errors: all as never } : { values, errors: {} }
  }

  const form = useForm<Values>({
    resolver,
    defaultValues: {
      id: instance?.id ?? suggestId(props.type, props.takenIds),
      name: instance?.name ?? '',
      host: instance?.host ?? '',
      opts: props.values,
      secrets: {},
    },
  })
  const errors = form.formState.errors

  const toInput = (v: Values): IntegrationInput => ({
    type: props.type,
    originalId: instance?.id,
    id: v.id,
    name: v.name,
    host: v.host && v.host !== NO_HOST ? v.host : undefined,
    options: fromFormValues(fields, v.opts).options,
    secrets: Object.fromEntries(Object.entries(v.secrets).filter(([, s]) => s)),
    expectedHash: props.expectedHash,
  })

  const showServerErrors = (fieldErrors?: Record<string, string>) => {
    for (const [k, m] of Object.entries(fieldErrors ?? {})) {
      if (k === 'id' || k === 'host' || k === 'name') form.setError(k, { message: m })
      else if (props.secretState[k]) form.setError(`secrets.${k}`, { message: m })
      else if (fields.some((f) => f.key === k)) form.setError(`opts.${k}`, { message: m })
    }
  }

  const onSave = form.handleSubmit((v) =>
    startSave(async () => {
      setFormError(null)
      const r = await saveIntegration(toInput(v))
      if (!r.ok) {
        setFormError(r.error)
        showServerErrors(r.fieldErrors)
        return
      }
      toast.success(r.message)
      if (props.embedded) return props.embedded.onSaved(r.id ?? v.id, v.name || props.typeName)
      router.push('/settings/integrations')
      router.refresh()
    }),
  )

  const onTest = form.handleSubmit((v) =>
    startTest(async () => {
      setTested(null)
      setTested(await testConnection(toInput(v)))
    }),
  )

  const onDelete = () =>
    startSave(async () => {
      const r = await deleteIntegration(instance!.id, props.expectedHash)
      if (!r.ok) {
        toast.error(r.error)
        return
      }
      toast.success(r.message)
      router.push('/settings/integrations')
      router.refresh()
    })

  const disabled = !writable || saving
  const Heading = props.embedded ? 'h2' : 'h1'

  return (
    <form onSubmit={onSave} className="max-w-2xl space-y-8" noValidate>
      <div>
        {!props.embedded && (
          <Link
            href="/settings/integrations"
            className="text-muted-foreground hover:text-foreground mb-4 inline-flex min-h-11 items-center gap-2 text-sm transition-colors sm:min-h-9"
          >
            <ArrowLeft className="size-4" aria-hidden /> Apps
          </Link>
        )}
        <div className="flex items-center gap-3">
          <span className="bg-muted flex size-11 shrink-0 items-center justify-center rounded-xl">
            <ConfigIcon name={props.icon} fallback={props.typeName} className="size-5.5" />
          </span>
          <div className="min-w-0">
            <Heading className="font-heading truncate text-2xl font-medium">
              {editing ? instance.name || props.typeName : `Add ${props.typeName}`}
            </Heading>
            {props.docsUrl && (
              <a
                href={props.docsUrl}
                target="_blank"
                rel="noreferrer"
                className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm"
              >
                About {props.typeName} <ExternalLink className="size-3.5" aria-hidden />
              </a>
            )}
          </div>
        </div>
      </div>

      {!writable && (
        <Alert>
          <AlertDescription>
            The config folder ({props.configDir}) is read-only, so this can only be changed in the config file.
          </AlertDescription>
        </Alert>
      )}

      <FieldSet disabled={disabled}>
        <FieldLegend>Name and place</FieldLegend>
        <FieldGroup>
          <Field data-invalid={!!errors.name}>
            <FieldLabel htmlFor="name">Name</FieldLabel>
            <Input id="name" placeholder={props.typeName} {...form.register('name')} />
            <FieldDescription>Shown on tiles. Leave empty to use &quot;{props.typeName}&quot;.</FieldDescription>
            <FieldError>{errors.name?.message}</FieldError>
          </Field>
          <Field data-invalid={!!errors.id}>
            <FieldLabel htmlFor="id">Id</FieldLabel>
            <Input
              id="id"
              readOnly={editing}
              aria-invalid={!!errors.id}
              className="font-mono"
              {...form.register('id')}
            />
            <FieldDescription>
              {editing
                ? "Tiles refer to this id, so it can't change here."
                : 'A short name the config uses for it. Lower-case letters, digits and dashes.'}
            </FieldDescription>
            <FieldError>{errors.id?.message}</FieldError>
          </Field>
          {props.hosts.length > 0 && (
            <Field data-invalid={!!errors.host}>
              <FieldLabel htmlFor="host">Runs on</FieldLabel>
              <Controller
                control={form.control}
                name="host"
                render={({ field }) => (
                  <Select value={field.value || NO_HOST} onValueChange={field.onChange} disabled={disabled}>
                    <SelectTrigger id="host" className="w-full sm:w-72">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_HOST}>Not set</SelectItem>
                      {props.hosts.map((h) => (
                        <SelectItem key={h.id} value={h.id}>
                          {h.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
              <FieldDescription>
                When that machine is asleep on purpose, this shows Asleep instead of Down.
              </FieldDescription>
              <FieldError>{errors.host?.message}</FieldError>
            </Field>
          )}
        </FieldGroup>
      </FieldSet>

      {fields.length > 0 && (
        <FieldSet disabled={disabled}>
          <FieldLegend>Connection</FieldLegend>
          <FieldGroup>
            {fields.map((f) => (
              <GeneratedField key={f.key} field={f} form={form} props={props} disabled={disabled} />
            ))}
          </FieldGroup>
        </FieldSet>
      )}

      <div className="space-y-3">
        {tested && (
          <p role="status" className="flex items-start gap-2 rounded-lg border p-4 text-sm">
            {tested.ok ? (
              <CircleCheck className="text-status-up mt-0.5 size-4 shrink-0" aria-hidden />
            ) : (
              <CircleX className="text-status-down mt-0.5 size-4 shrink-0" aria-hidden />
            )}
            <span>
              {!tested.ok && <span className="font-medium">Couldn&apos;t connect. </span>}
              {tested.message}
            </span>
          </p>
        )}
        {formError && (
          <p role="alert" className="text-destructive text-sm">
            {formError}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2 [&_button]:h-11 sm:[&_button]:h-9 [&>a]:h-11 sm:[&>a]:h-9">
          {writable && (
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="animate-spin" aria-hidden />}{' '}
              {editing ? 'Save changes' : `Add ${props.typeName}`}
            </Button>
          )}
          <Button type="button" variant="outline" onClick={onTest} disabled={testing || saving}>
            {testing && <Loader2 className="animate-spin" aria-hidden />} Test connection
          </Button>
          {props.embedded ? (
            <Button type="button" variant="ghost" onClick={props.embedded.onCancel}>
              Cancel
            </Button>
          ) : (
            <Button asChild variant="ghost">
              <Link href="/settings/integrations">Cancel</Link>
            </Button>
          )}
          {editing && writable && (
            <Dialog>
              <DialogTrigger asChild>
                <Button type="button" variant="ghost" className="text-destructive sm:ml-auto">
                  Remove
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Remove {instance.name || instance.id}?</DialogTitle>
                  <DialogDescription>
                    Its tiles stop showing numbers and it leaves the health check. Its saved keys stay in Settings, Keys
                    and passwords until you delete them there.
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <DialogClose asChild>
                    <Button variant="outline">Keep it</Button>
                  </DialogClose>
                  <Button variant="destructive" onClick={onDelete} disabled={saving}>
                    Remove app
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}
        </div>
      </div>
    </form>
  )
}

function GeneratedField({
  field: f,
  form,
  props,
  disabled,
}: {
  field: FormField
  form: ReturnType<typeof useForm<Values>>
  props: IntegrationFormProps
  disabled: boolean
}) {
  const id = `opt-${f.key}`
  const err = f.kind === 'secret' ? form.formState.errors.secrets?.[f.key] : form.formState.errors.opts?.[f.key]
  const optional =
    !f.required && f.kind !== 'boolean' ? <span className="text-muted-foreground font-normal"> (optional)</span> : null
  const description = f.description && <FieldDescription>{f.description}</FieldDescription>

  if (f.kind === 'boolean')
    return (
      <Field orientation="horizontal" data-invalid={!!err}>
        <FieldContent>
          <FieldLabel htmlFor={id}>{f.label}</FieldLabel>
          {description}
        </FieldContent>
        <Controller
          control={form.control}
          name={`opts.${f.key}`}
          render={({ field }) => (
            <Switch id={id} checked={field.value === true} onCheckedChange={field.onChange} disabled={disabled} />
          )}
        />
      </Field>
    )

  if (f.kind === 'secret') {
    const s = props.secretState[f.key]
    const state =
      s?.status === 'environment'
        ? `Comes from the environment (PORTALGOO_SECRET_${s.name?.toUpperCase()}). A value typed here is stored but the environment wins.`
        : s?.status === 'database'
          ? `Set${s.changed ? `, last changed ${s.changed}` : ''}. Leave empty to keep it.`
          : 'Not set yet.'
    return (
      <Field data-invalid={!!err}>
        <FieldLabel htmlFor={id}>
          {f.label}
          {optional}
        </FieldLabel>
        <Input
          id={id}
          type="password"
          autoComplete="off"
          placeholder={s?.status === 'missing' ? '' : '••••••••'}
          aria-invalid={!!err}
          {...form.register(`secrets.${f.key}`)}
        />
        <FieldDescription>
          {f.description ? `${f.description}. ` : ''}
          {state}
        </FieldDescription>
        <FieldError>{err?.message}</FieldError>
      </Field>
    )
  }

  return (
    <Field data-invalid={!!err}>
      <FieldLabel htmlFor={id}>
        {f.label}
        {optional}
      </FieldLabel>
      {f.kind === 'enum' ? (
        <Controller
          control={form.control}
          name={`opts.${f.key}`}
          render={({ field }) => (
            <Select
              value={typeof field.value === 'string' && field.value ? field.value : undefined}
              onValueChange={field.onChange}
              disabled={disabled}
            >
              <SelectTrigger id={id} className="w-full sm:w-72" aria-invalid={!!err}>
                <SelectValue placeholder={f.default !== undefined ? `${String(f.default)} (default)` : 'Choose'} />
              </SelectTrigger>
              <SelectContent>
                {f.options?.map((o) => (
                  <SelectItem key={o} value={o}>
                    {o}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
      ) : f.kind === 'structured' ? (
        <Textarea
          id={id}
          rows={5}
          className="font-mono text-sm"
          spellCheck={false}
          aria-invalid={!!err}
          {...form.register(`opts.${f.key}`)}
        />
      ) : (
        <Input
          id={id}
          inputMode={f.kind === 'number' || f.kind === 'integer' ? 'decimal' : f.kind === 'url' ? 'url' : undefined}
          type={f.kind === 'url' ? 'url' : 'text'}
          placeholder={
            f.default !== undefined
              ? `${String(f.default)} (default)`
              : f.kind === 'url'
                ? 'http://192.168.1.10:8989'
                : ''
          }
          aria-invalid={!!err}
          {...form.register(`opts.${f.key}`)}
        />
      )}
      {description}
      {f.kind === 'structured' && <FieldDescription>Written as YAML.</FieldDescription>}
      <FieldError>{err?.message}</FieldError>
    </Field>
  )
}
