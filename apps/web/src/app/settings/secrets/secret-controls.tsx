'use client'

import { KeyRound } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { deleteSecretAction, setSecretAction } from './actions'

/** Add a secret (no name given) or set or replace a named one. The value field is write-only. */
export function SetSecretButton({
  name,
  replace,
  stretched,
}: {
  name?: string
  replace?: boolean
  /** Spread over the whole row (the row is `relative`), so tapping anywhere on it opens the dialog. */
  stretched?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Adding a name that's already stored: the server asks first, and the next Save replaces it.
  const [confirmReplace, setConfirmReplace] = useState(false)
  const [pending, start] = useTransition()
  const label = name ? (replace ? 'Replace' : 'Set') : 'Add a key'
  return (
    <>
      <Button
        variant={name ? 'outline' : 'default'}
        size={name ? 'sm' : 'default'}
        onClick={() => setOpen(true)}
        className={cn(
          name ? 'h-11 sm:h-8' : 'h-11 sm:h-9',
          stretched && 'after:absolute after:inset-0 after:content-[""]',
        )}
      >
        {!name && <KeyRound aria-hidden />} {label}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o)
          if (!o) {
            setError(null)
            setConfirmReplace(false)
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{name ? `${label} ${name}` : 'Add a secret'}</DialogTitle>
            <DialogDescription>
              The value is encrypted when saved and never shown again.{replace ? ' The old value is overwritten.' : ''}
            </DialogDescription>
          </DialogHeader>
          <form
            autoComplete="off"
            onSubmit={(e) => {
              e.preventDefault()
              const f = new FormData(e.currentTarget)
              start(async () => {
                const r = await setSecretAction({
                  name: name ?? String(f.get('name')),
                  value: String(f.get('value')),
                  replace: !!replace || confirmReplace,
                })
                if (!r.ok) {
                  setConfirmReplace(!!r.exists)
                  return setError(r.error)
                }
                toast.success(r.message)
                setOpen(false)
              })
            }}
          >
            <FieldGroup>
              {error && (
                <Alert variant={confirmReplace ? 'default' : 'destructive'}>
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
              {!name && (
                <Field>
                  <FieldLabel htmlFor="secret-name">Name</FieldLabel>
                  <Input
                    id="secret-name"
                    name="name"
                    required
                    pattern="[a-z0-9_]+"
                    maxLength={200}
                    autoComplete="off"
                    readOnly={confirmReplace}
                  />
                  <FieldDescription>Lower-case letters, digits and _, as the config names it: sonarr_api_key.</FieldDescription>
                </Field>
              )}
              <Field>
                <FieldLabel htmlFor="secret-value">Value</FieldLabel>
                <Input id="secret-value" name="value" type="password" required autoComplete="new-password" />
              </Field>
              <DialogFooter>
                <Button type="submit" disabled={pending}>
                  {pending ? 'Saving…' : confirmReplace ? 'Replace' : 'Save'}
                </Button>
              </DialogFooter>
            </FieldGroup>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}

export function DeleteSecretButton({ name, inUse }: { name: string; inUse: boolean }) {
  const [open, setOpen] = useState(false)
  const [pending, start] = useTransition()
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)} className="relative z-10 h-11 sm:h-8">
        Delete
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {name}?</DialogTitle>
            <DialogDescription>
              {inUse
                ? 'The config still uses it, so whatever needs it stops working until it is set again.'
                : 'Nothing in the config uses it.'}{' '}
              This can&apos;t be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Keep</Button>
            </DialogClose>
            <Button
              variant="destructive"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await deleteSecretAction(name)
                  if (r.ok) toast.success(r.message)
                  else toast.error(r.error)
                  setOpen(false)
                })
              }
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
