'use server'

import { acceptInvite, UserInputError } from '@portalgoo/auth'
import { runtime } from '@/lib/server/runtime'

export type InviteState = { error?: string; done?: boolean; email?: string }

export async function acceptInviteAction(_prev: InviteState, form: FormData): Promise<InviteState> {
  const code = String(form.get('code') ?? '')
  const password = String(form.get('password') ?? '')
  if (password !== String(form.get('confirm') ?? '')) return { error: "The two passwords don't match." }
  const rt = await runtime()
  try {
    const { email } = await acceptInvite(rt.auth, code, password)
    rt.log.info({ email }, 'Invite accepted')
    return { done: true, email }
  } catch (e) {
    return { error: e instanceof UserInputError ? e.message : `That didn't work: ${(e as Error).message}` }
  }
}
