'use client'

import { Check, Copy, KeyRound, MoreHorizontal, Trash2, UserPlus } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'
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
} from '@/components/ui/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { inviteAction, newLinkAction, removeAction, setRoleAction, type UsersResult } from './actions'

function CopyLink({ link }: { link: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex gap-2">
      <Input
        readOnly
        value={link}
        aria-label="Invite link"
        className="font-mono text-xs"
        onFocus={(e) => e.target.select()}
      />
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label="Copy link"
        onClick={() =>
          void navigator.clipboard.writeText(link).then(
            () => setCopied(true),
            () => toast.error("Couldn't copy. Select the link and copy it."),
          )
        }
      >
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      </Button>
    </div>
  )
}

const ROLES = [
  { value: 'viewer', label: 'Viewer', help: 'Can look at the dashboard and machines, and change nothing' },
  { value: 'admin', label: 'Admin', help: 'Can also change settings, apps, machines and users' },
]

const LINK_HELP = 'Send this to them yourself. It works once, for 7 days, and sets their password.'

export function InviteButton() {
  const [open, setOpen] = useState(false)
  const [role, setRole] = useState('viewer')
  const [result, setResult] = useState<UsersResult | null>(null)
  const [pending, start] = useTransition()
  const reset = (o: boolean) => {
    setOpen(o)
    if (!o) {
      setResult(null)
      setRole('viewer')
    }
  }
  return (
    <>
      <Button onClick={() => setOpen(true)} className="h-11 sm:h-9">
        <UserPlus aria-hidden /> Invite someone
      </Button>
      <Dialog open={open} onOpenChange={reset}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Invite someone</DialogTitle>
            <DialogDescription>
              You&apos;ll get a link to send them. It lets them pick a password and sign in.
            </DialogDescription>
          </DialogHeader>
          {result?.ok && result.link ? (
            <div className="space-y-2">
              <p className="text-sm">{result.message}</p>
              <CopyLink link={result.link} />
              <p className="text-muted-foreground text-sm">{LINK_HELP}</p>
              <DialogFooter>
                <DialogClose asChild>
                  <Button>Done</Button>
                </DialogClose>
              </DialogFooter>
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const f = new FormData(e.currentTarget)
                start(async () =>
                  setResult(await inviteAction({ name: String(f.get('name')), email: String(f.get('email')), role })),
                )
              }}
            >
              <FieldGroup>
                {result && !result.ok && (
                  <Alert variant="destructive">
                    <AlertDescription>{result.error}</AlertDescription>
                  </Alert>
                )}
                <Field>
                  <FieldLabel htmlFor="invite-name">Name</FieldLabel>
                  <Input id="invite-name" name="name" required autoComplete="off" />
                </Field>
                <Field>
                  <FieldLabel htmlFor="invite-email">Email</FieldLabel>
                  <Input id="invite-email" name="email" type="email" required autoComplete="off" />
                </Field>
                <Field>
                  <FieldLabel>What they can do</FieldLabel>
                  <RadioGroup value={role} onValueChange={setRole} className="gap-2">
                    {ROLES.map((r) => (
                      <label
                        key={r.value}
                        className="hover:bg-accent/50 has-[[data-state=checked]]:border-foreground/30 flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm transition-colors"
                      >
                        <RadioGroupItem value={r.value} className="mt-0.5" />
                        <span>
                          <span className="font-medium">{r.label}</span>
                          <span className="text-muted-foreground block text-xs">{r.help}</span>
                        </span>
                      </label>
                    ))}
                  </RadioGroup>
                  <FieldDescription>Single sign-on with the same email works too, if it&apos;s turned on.</FieldDescription>
                </Field>
                <DialogFooter>
                  <Button type="submit" disabled={pending}>
                    {pending ? 'Making the link…' : 'Make an invite link'}
                  </Button>
                </DialogFooter>
              </FieldGroup>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}

export function UserActions({
  id,
  name,
  role,
  lastAdmin,
  self,
}: {
  id: string
  name: string
  role: 'admin' | 'viewer'
  lastAdmin: boolean
  self: boolean
}) {
  const [pending, start] = useTransition()
  const [link, setLink] = useState<string | null>(null)
  const [confirm, setConfirm] = useState(false)
  const run = (fn: () => Promise<UsersResult>, after?: (r: UsersResult) => void) =>
    start(async () => {
      const r = await fn()
      if (!r.ok) toast.error(r.error)
      else if (!r.link) toast.success(r.message)
      after?.(r)
    })
  return (
    <div className="flex items-center gap-1 max-sm:pl-12">
      <Select value={role} disabled={pending || lastAdmin} onValueChange={(r) => run(() => setRoleAction(id, r))}>
        <SelectTrigger
          className="h-11 w-32 sm:h-9 data-[size=default]:h-11 sm:data-[size=default]:h-9"
          aria-label={`Role for ${name}`}
          title={lastAdmin ? 'The only admin' : undefined}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="viewer">Viewer</SelectItem>
          <SelectItem value="admin">Admin</SelectItem>
        </SelectContent>
      </Select>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            disabled={pending}
            aria-label={`More for ${name}`}
            className="text-muted-foreground hover:text-foreground size-11 sm:size-9"
          >
            <MoreHorizontal aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          <DropdownMenuItem
            className="min-h-10 sm:min-h-8"
            onSelect={() =>
              run(
                () => newLinkAction(id),
                (r) => r.ok && r.link && setLink(r.link),
              )
            }
          >
            <KeyRound aria-hidden /> New password link
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            className="min-h-10 sm:min-h-8"
            disabled={lastAdmin}
            onSelect={() => setConfirm(true)}
          >
            <Trash2 aria-hidden /> {lastAdmin ? "Can't remove the only admin" : self ? 'Remove my account' : `Remove ${name}`}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={!!link} onOpenChange={(o) => !o && setLink(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Password link for {name}</DialogTitle>
            <DialogDescription>Any earlier link for {name} has stopped working.</DialogDescription>
          </DialogHeader>
          {link && <CopyLink link={link} />}
          <p className="text-muted-foreground text-sm">{LINK_HELP} Setting a password signs them out everywhere.</p>
        </DialogContent>
      </Dialog>
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove {name}?</DialogTitle>
            <DialogDescription>
              {self
                ? 'This is your own account. You will be signed out and can only come back if another admin invites you.'
                : 'They are signed out at once and can no longer sign in, with a password or single sign-on (unless the provider lets them in again).'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Keep {self ? 'it' : name}</Button>
            </DialogClose>
            <Button
              variant="destructive"
              disabled={pending}
              onClick={() =>
                run(
                  () => removeAction(id),
                  () => setConfirm(false),
                )
              }
            >
              Remove
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
