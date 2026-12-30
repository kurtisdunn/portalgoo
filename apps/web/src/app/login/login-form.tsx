'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldGroup, FieldLabel, FieldSeparator } from '@/components/ui/field'
import { PasswordInput } from '@/components/password-input'
import { Input } from '@/components/ui/input'
import { authClient } from '@/lib/auth-client'

/** Only same-site paths are allowed as a destination after signing in. */
function safeNext(next: string | undefined) {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/'
}

/** Why single sign-on sent the person back here (Better Auth's error codes), in plain words. */
function ssoMessage(code: string): string {
  if (code === 'unable_to_create_user' || code === 'unable_to_create_session')
    return "Your single sign-on account isn't allowed into Portalgoo. Ask an admin to add you to the right group."
  if (code === 'access_denied') return 'Single sign-on was cancelled.'
  if (code === 'account_not_linked')
    return 'An account with that email already exists, and the provider did not confirm the email. Ask an admin.'
  return "Single sign-on didn't work. Try again, or sign in with your password."
}

export function LoginForm({
  next,
  sso,
  ssoError,
}: {
  next?: string
  sso?: { name: string } | null
  ssoError?: string
}) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(ssoError ? ssoMessage(ssoError) : null)
  const [redirecting, setRedirecting] = useState(false)
  async function signInSso() {
    setRedirecting(true)
    setError(null)
    const { error } = await authClient.signIn.social({
      provider: 'oidc',
      callbackURL: safeNext(next),
      errorCallbackURL: '/login',
    })
    if (error) {
      setRedirecting(false)
      setError(ssoMessage(error.code ?? ''))
    }
  }
  const [pending, setPending] = useState(false)
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    setPending(true)
    setError(null)
    const { error } = await authClient.signIn.email({
      email: String(form.get('email')),
      password: String(form.get('password')),
    })
    if (error) {
      setPending(false)
      setError(
        error.status === 429
          ? 'Too many attempts from this address. Wait 15 minutes, then try again.'
          : error.status === 403
            ? `Portalgoo doesn't accept sign-ins at ${window.location.origin}. Use its usual address, or add this one to PORTALGOO_TRUSTED_HOSTS.`
            : error.status === 401
              ? "That email and password don't match an account."
              : "Couldn't sign in. Try again in a moment.",
      )
      return
    }
    router.replace(safeNext(next))
    router.refresh()
  }
  return (
    <form onSubmit={submit}>
      <FieldGroup>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <Field>
          <FieldLabel htmlFor="email">Email</FieldLabel>
          <Input id="email" name="email" type="email" autoComplete="username" required autoFocus={!ssoError} />
        </Field>
        <Field>
          <FieldLabel htmlFor="password">Password</FieldLabel>
          <PasswordInput id="password" name="password" autoComplete="current-password" required />
        </Field>
        <Button type="submit" disabled={pending || redirecting}>
          {pending ? 'Signing in…' : 'Sign in'}
        </Button>
        {sso && (
          <>
            <FieldSeparator>or</FieldSeparator>
            <Button type="button" variant="outline" disabled={pending || redirecting} onClick={signInSso}>
              {redirecting ? 'Opening…' : `Sign in with ${sso.name}`}
            </Button>
          </>
        )}
      </FieldGroup>
    </form>
  )
}
