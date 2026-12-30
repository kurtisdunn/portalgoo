'use server'

import { createFirstAdmin, SetupClosedError } from '@portalgoo/auth'
import { setState } from '@portalgoo/db'
import { z } from 'zod'
import { runtime } from '@/lib/server/runtime'

const input = z.object({
  name: z.string().trim().min(1, 'Enter your name.').max(100),
  email: z.email('Enter an email address.').max(200),
  password: z.string().min(10, 'Use at least 10 characters.').max(256),
})

export type SetupState = { error?: string; fieldErrors?: Record<string, string>; done?: boolean; email?: string }

export async function setupAction(_prev: SetupState, form: FormData): Promise<SetupState> {
  const parsed = input.safeParse(Object.fromEntries(form))
  if (!parsed.success)
    return { fieldErrors: Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])) }
  const rt = await runtime()
  try {
    await createFirstAdmin(rt.auth, rt.conn, parsed.data)
    rt.log.info('First admin created')
    // The first admin starts the setup wizard (/welcome); the dashboard offers to resume it until it's finished.
    await setState(rt.conn, 'setup.wizard', JSON.stringify({ step: 'basics', finished: false, completed: [] }))
    return { done: true, email: parsed.data.email }
  } catch (e) {
    if (e instanceof SetupClosedError) return { error: e.message }
    return { error: (e as Error).message }
  }
}
