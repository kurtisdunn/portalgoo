'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { pruneNow, saveRetention, type RetentionInput } from './actions'

const FIELDS = [
  { key: 'raw', label: 'Minute by minute', help: 'For the 1-hour and 24-hour charts. Usually 2 days.' },
  { key: 'medium', label: 'Every 15 minutes', help: 'For the 7-day and 30-day charts. Usually 90 days.' },
  { key: 'long', label: 'Hourly', help: 'For the 1-year charts. Usually 365 days.' },
] as const

const UNITS: Record<string, string> = { m: 'minutes', h: 'hours', d: 'days', w: 'weeks' }

/** "2d" as a number and a unit picker, so nobody has to remember the letters. */
function DurationInput({
  id,
  value,
  onChange,
  disabled,
  describedBy,
}: {
  id: string
  value: string
  onChange: (v: string) => void
  disabled: boolean
  describedBy: string
}) {
  const m = /^(\d+)([smhdw])$/.exec(value)
  const n = m?.[1] ?? value.replace(/\D/g, '')
  const unit = m?.[2] ?? 'd'
  const units = UNITS[unit] ? UNITS : { ...UNITS, [unit]: unit }
  return (
    <div className="flex gap-2">
      <Input
        id={id}
        type="number"
        min={1}
        inputMode="numeric"
        value={n}
        onChange={(e) => onChange(`${e.target.value.replace(/\D/g, '')}${unit}`)}
        required
        disabled={disabled}
        className="h-11 w-24 tabular-nums sm:h-9"
        aria-describedby={describedBy}
      />
      <Select value={unit} onValueChange={(u) => onChange(`${n}${u}`)} disabled={disabled}>
        <SelectTrigger aria-label="Unit" className="h-11 flex-1 sm:h-9 data-[size=default]:h-11 sm:data-[size=default]:h-9">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {Object.entries(units).map(([k, label]) => (
            <SelectItem key={k} value={k}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

/** Retention for each history table, saved to portalgoo.yaml. */
export function RetentionForm({
  initial,
  postgres,
  writable,
}: {
  initial: RetentionInput
  postgres: boolean
  writable: boolean
}) {
  const [values, setValues] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const changed = JSON.stringify(values) !== JSON.stringify(initial)
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        start(async () => {
          const r = await saveRetention(values)
          if (r.ok) {
            setError(null)
            toast.success(r.message)
          } else setError(r.error)
        })
      }}
    >
      <FieldGroup>
        <div className="grid gap-4 sm:grid-cols-3">
          {FIELDS.map((f) => (
            <Field key={f.key}>
              <FieldLabel htmlFor={`keep-${f.key}`}>{f.label}</FieldLabel>
              <DurationInput
                id={`keep-${f.key}`}
                value={values[f.key]}
                onChange={(v) => setValues({ ...values, [f.key]: v })}
                disabled={!writable}
                describedBy={`keep-${f.key}-help`}
              />
              <FieldDescription id={`keep-${f.key}-help`}>{f.help}</FieldDescription>
            </Field>
          ))}
        </div>
        {postgres && (
          <Field orientation="horizontal">
            <Switch
              id="unlogged"
              checked={values.postgresUnloggedRaw ?? true}
              onCheckedChange={(v) => setValues({ ...values, postgresUnloggedRaw: v })}
              disabled={!writable}
            />
            <div>
              <FieldLabel htmlFor="unlogged">Skip the write-ahead log for minute-by-minute history</FieldLabel>
              <FieldDescription>
                Saves most of the disk writes. The minute table isn&apos;t replicated and is emptied if Postgres
                crashes; the 15-minute and hourly history are kept as usual.
              </FieldDescription>
            </div>
          </Field>
        )}
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <div>
          <Button type="submit" disabled={!writable || !changed || pending} className="h-11 sm:h-9">
            {pending ? 'Saving…' : changed ? 'Save' : 'Saved'}
          </Button>
        </div>
      </FieldGroup>
    </form>
  )
}

export function PruneButton() {
  const [pending, start] = useTransition()
  return (
    <Button
      variant="outline"
      className="h-11 sm:h-9"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await pruneNow()
          if (r.ok) toast.success(r.message)
          else toast.error(r.error)
        })
      }
    >
      {pending ? 'Clearing…' : 'Clear old history now'}
    </Button>
  )
}
