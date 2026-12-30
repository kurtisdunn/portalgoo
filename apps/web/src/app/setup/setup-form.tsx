'use client'

import { useRouter } from 'next/navigation'
import { useActionState, useEffect, useRef } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldError, FieldGroup, FieldLabel, FieldDescription } from '@/components/ui/field'
import { PasswordInput } from '@/components/password-input'
import { Input } from '@/components/ui/input'
import { authClient } from '@/lib/auth-client'
import { setupAction, type SetupState } from './actions'

export function SetupForm() {
  const [state, action, pending] = useActionState<SetupState, FormData>(setupAction, {})
  const password = useRef('')
  const router = useRouter()
  useEffect(() => {
    if (!state.done || !state.email) return
    void authClient.signIn.email({ email: state.email, password: password.current }).then(() => {
      router.replace('/welcome')
      router.refresh()
    })
  }, [state, router])
  return (
    <form
      action={action}
      onSubmit={(e) => (password.current = String(new FormData(e.currentTarget).get('password') ?? ''))}
    >
      <FieldGroup>
        {state.error && (
          <Alert variant="destructive">
            <AlertDescription>{state.error}</AlertDescription>
          </Alert>
        )}
        <Field data-invalid={!!state.fieldErrors?.name}>
          <FieldLabel htmlFor="name">Your name</FieldLabel>
          <Input id="name" name="name" autoComplete="name" required />
          <FieldError>{state.fieldErrors?.name}</FieldError>
        </Field>
        <Field data-invalid={!!state.fieldErrors?.email}>
          <FieldLabel htmlFor="email">Email</FieldLabel>
          <Input id="email" name="email" type="email" autoComplete="email" required />
          <FieldError>{state.fieldErrors?.email}</FieldError>
        </Field>
        <Field data-invalid={!!state.fieldErrors?.password}>
          <FieldLabel htmlFor="password">Password</FieldLabel>
          <PasswordInput id="password" name="password" autoComplete="new-password" minLength={10} required />
          <FieldDescription>At least 10 characters.</FieldDescription>
          <FieldError>{state.fieldErrors?.password}</FieldError>
        </Field>
        <Button type="submit" disabled={pending || state.done}>
          {state.done ? 'Signing you in…' : pending ? 'Creating…' : 'Create admin account'}
        </Button>
      </FieldGroup>
    </form>
  )
}
