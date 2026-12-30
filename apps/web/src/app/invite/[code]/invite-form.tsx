'use client'

import { useRouter } from 'next/navigation'
import { useActionState, useEffect, useRef } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { PasswordInput } from '@/components/password-input'
import { Input } from '@/components/ui/input'
import { authClient } from '@/lib/auth-client'
import { acceptInviteAction, type InviteState } from './actions'

export function InviteForm({ code, email }: { code: string; email: string }) {
  const [state, action, pending] = useActionState<InviteState, FormData>(acceptInviteAction, {})
  const password = useRef('')
  const router = useRouter()
  useEffect(() => {
    if (!state.done || !state.email) return
    void authClient.signIn.email({ email: state.email, password: password.current }).then(({ error }) => {
      router.replace(error ? '/login' : '/')
      router.refresh()
    })
  }, [state, router])
  return (
    <form
      action={action}
      onSubmit={(e) => (password.current = String(new FormData(e.currentTarget).get('password') ?? ''))}
    >
      <input type="hidden" name="code" value={code} />
      <FieldGroup>
        {state.error && (
          <Alert variant="destructive">
            <AlertDescription>{state.error}</AlertDescription>
          </Alert>
        )}
        <Field>
          <FieldLabel htmlFor="email">Email</FieldLabel>
          <Input id="email" name="username" value={email} readOnly autoComplete="username" />
        </Field>
        <Field>
          <FieldLabel htmlFor="password">Password</FieldLabel>
          <PasswordInput id="password" name="password" autoComplete="new-password" minLength={10} required autoFocus />
          <FieldDescription>At least 10 characters.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="confirm">Password again</FieldLabel>
          <PasswordInput id="confirm" name="confirm" autoComplete="new-password" minLength={10} required />
        </Field>
        <Button type="submit" disabled={pending || state.done}>
          {state.done ? 'Signing you in…' : pending ? 'Saving…' : 'Set password'}
        </Button>
      </FieldGroup>
    </form>
  )
}
