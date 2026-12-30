'use server'

import { createInvite, inviteUser, LastAdminError, removeUser, setRole, UserInputError, type Role } from '@portalgoo/auth'
import { revalidatePath } from 'next/cache'
import { runtime } from '@/lib/server/runtime'
import { requireAdmin } from '@/lib/server/session'

/**
 * Settings > Users (SPEC.md, Authentication). Every action checks the admin role again here, whatever the page
 * showed, and the last-admin rule is enforced in @portalgoo/auth, below the UI.
 */

export type UsersResult = { ok: true; message: string; link?: string } | { ok: false; error: string }

const isRole = (r: unknown): r is Role => r === 'admin' || r === 'viewer'

async function linkFor(code: string) {
  return `${(await runtime()).env.publicUrl}/invite/${code}`
}

function failure(e: unknown): UsersResult {
  if (e instanceof LastAdminError || e instanceof UserInputError) return { ok: false, error: e.message }
  return { ok: false, error: `That didn't work: ${(e as Error).message}` }
}

export async function inviteAction(input: { name: string; email: string; role: string }): Promise<UsersResult> {
  const admin = await requireAdmin()
  if (!isRole(input.role)) return { ok: false, error: 'Pick admin or viewer.' }
  const rt = await runtime()
  try {
    const r = await inviteUser(rt.auth, {
      name: String(input.name ?? ''),
      email: String(input.email ?? ''),
      role: input.role,
    })
    rt.log.info({ by: admin.id, userId: r.userId, role: input.role }, 'User invited')
    revalidatePath('/settings/users')
    return { ok: true, message: `Invited ${input.email.trim()}.`, link: await linkFor(r.code) }
  } catch (e) {
    return failure(e)
  }
}

export async function newLinkAction(userId: string): Promise<UsersResult> {
  const admin = await requireAdmin()
  const rt = await runtime()
  try {
    const r = await createInvite(rt.auth, String(userId))
    rt.log.info({ by: admin.id, userId }, 'Invite link issued')
    revalidatePath('/settings/users')
    return {
      ok: true,
      message: 'New link made. Any earlier link for this person stops working.',
      link: await linkFor(r.code),
    }
  } catch (e) {
    return failure(e)
  }
}

export async function setRoleAction(userId: string, role: string): Promise<UsersResult> {
  const admin = await requireAdmin()
  if (!isRole(role)) return { ok: false, error: 'Pick admin or viewer.' }
  const rt = await runtime()
  try {
    await setRole(rt.auth, rt.conn, String(userId), role)
    rt.log.info({ by: admin.id, userId, role }, 'Role changed')
    revalidatePath('/settings/users')
    return { ok: true, message: role === 'admin' ? 'Now an admin.' : 'Now a viewer.' }
  } catch (e) {
    return failure(e)
  }
}

export async function removeAction(userId: string): Promise<UsersResult> {
  const admin = await requireAdmin()
  const rt = await runtime()
  try {
    await removeUser(rt.auth, rt.conn, String(userId))
    rt.log.info({ by: admin.id, userId }, 'User removed')
    revalidatePath('/settings/users')
    return { ok: true, message: 'Removed.' }
  } catch (e) {
    return failure(e)
  }
}
