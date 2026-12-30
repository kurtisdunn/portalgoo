import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { Connection } from '@portalgoo/db'
import type { Kysely } from 'kysely'
import type { Auth } from './index'
import { OIDC_PROVIDER_ID } from './oidc'
import type { Role } from './roles'

/**
 * Users, managed by admins (SPEC.md, Authentication and Settings > Users). Sign-up stays closed: an admin invites
 * someone, which creates their account and an invite link. The link is single use, lasts INVITE_DAYS, and sets the
 * account's password. The same link doubles as a password reset: issuing a new one replaces the old.
 *
 * The rule that holds everything together: there is always at least one admin. Demoting or removing the last one
 * is refused, and changes to admins are serialised through a lease so two admins demoting each other at once can't
 * both win.
 */

export const INVITE_DAYS = 7
// The project's first name; stored in the database, so it stays or pending invites would stop working.
const INVITE_PREFIX = 'hangar-invite:'

export class LastAdminError extends Error {
  constructor() {
    super("Portalgoo needs at least one admin. Make someone else an admin first.")
  }
}
export class UserInputError extends Error {}

export interface UserSummary {
  id: string
  name: string
  email: string
  role: Role
  createdAt: Date
  /** How this person can sign in: a password, single sign-on, or neither yet (invite not accepted). */
  password: boolean
  sso: boolean
  invite: { expiresAt: Date } | null
}

interface AuthTables {
  auth_user: { id: string; name: string; email: string; role: string | null; createdAt: unknown }
  auth_account: { userId: string; providerId: string }
  auth_verification: { identifier: string; expiresAt: unknown }
}
const tables = (conn: Connection) => conn.db as unknown as Kysely<AuthTables>
const toDate = (v: unknown) => (v instanceof Date ? v : new Date(v as string | number))

export async function listUsers(conn: Connection): Promise<UserSummary[]> {
  const db = tables(conn)
  const [users, accounts, invites] = await Promise.all([
    db.selectFrom('auth_user').select(['id', 'name', 'email', 'role', 'createdAt']).execute(),
    db.selectFrom('auth_account').select(['userId', 'providerId']).execute(),
    db
      .selectFrom('auth_verification')
      .select(['identifier', 'expiresAt'])
      .where('identifier', 'like', `${INVITE_PREFIX}%`)
      .execute(),
  ])
  const now = Date.now()
  return users
    .map((u) => {
      const invite = invites.find((i) => i.identifier === INVITE_PREFIX + u.id)
      const expiresAt = invite ? toDate(invite.expiresAt) : null
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        role: (u.role === 'admin' ? 'admin' : 'viewer') as Role,
        createdAt: toDate(u.createdAt),
        password: accounts.some((a) => a.userId === u.id && a.providerId === 'credential'),
        sso: accounts.some((a) => a.userId === u.id && a.providerId === OIDC_PROVIDER_ID),
        invite: expiresAt && expiresAt.getTime() > now ? { expiresAt } : null,
      }
    })
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
}

async function adminCount(conn: Connection): Promise<number> {
  const r = await tables(conn)
    .selectFrom('auth_user')
    .select((eb) => eb.fn.countAll<number>().as('n'))
    .where('role', '=', 'admin')
    .executeTakeFirst()
  return Number(r?.n ?? 0)
}

async function roleOfUser(conn: Connection, userId: string): Promise<Role | null> {
  const u = await tables(conn).selectFrom('auth_user').select('role').where('id', '=', userId).executeTakeFirst()
  if (!u) return null
  return u.role === 'admin' ? 'admin' : 'viewer'
}

/** Runs fn while holding the admin-change lease, so the last-admin check and the write can't interleave. */
async function withAdminLease<T>(conn: Connection, fn: () => Promise<T>): Promise<T> {
  const { acquireLease, releaseLease } = await import('@portalgoo/db')
  const holder = `users-${randomBytes(6).toString('hex')}`
  for (let i = 0; i < 50; i++) {
    if (await acquireLease(conn, 'admin-change', holder, 30)) {
      try {
        return await fn()
      } finally {
        await releaseLease(conn, 'admin-change', holder)
      }
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error('Another change to admins is in progress. Try again in a moment.')
}

/** Changes a user's role. Refuses to demote the last admin. */
export async function setRole(auth: Auth, conn: Connection, userId: string, role: Role): Promise<void> {
  await withAdminLease(conn, async () => {
    const current = await roleOfUser(conn, userId)
    if (!current) throw new UserInputError("That user doesn't exist any more.")
    if (current === role) return
    if (current === 'admin' && (await adminCount(conn)) <= 1) throw new LastAdminError()
    const ctx = await auth.$context
    await ctx.internalAdapter.updateUser(userId, { role })
  })
}

/** Removes a user, their sessions, sign-in methods and invite. Refuses to remove the last admin. */
export async function removeUser(auth: Auth, conn: Connection, userId: string): Promise<void> {
  await withAdminLease(conn, async () => {
    const current = await roleOfUser(conn, userId)
    if (!current) return
    if (current === 'admin' && (await adminCount(conn)) <= 1) throw new LastAdminError()
    const ctx = await auth.$context
    await ctx.internalAdapter.deleteVerificationByIdentifier(INVITE_PREFIX + userId)
    await ctx.internalAdapter.deleteUserSessions(userId)
    await ctx.internalAdapter.deleteAccounts(userId)
    await ctx.internalAdapter.deleteUser(userId)
  })
}

const EMAIL = /^[^\s@]+@[^\s@]+$/
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

/**
 * Creates the account and returns its invite code (`<userId>.<token>`, for `/invite/<code>`). The account can't be
 * signed in to with a password until the invite is accepted; with SSO on, it can be used by SSO straight away.
 */
export async function inviteUser(
  auth: Auth,
  input: { name: string; email: string; role: Role },
): Promise<{ userId: string; code: string; expiresAt: Date }> {
  const name = input.name.trim()
  const email = input.email.trim().toLowerCase()
  if (!name) throw new UserInputError('Give the person a name.')
  if (!EMAIL.test(email)) throw new UserInputError("That isn't an email address.")
  if (input.role !== 'admin' && input.role !== 'viewer') throw new UserInputError('Pick admin or viewer.')
  const ctx = await auth.$context
  if (await ctx.internalAdapter.findUserByEmail(email)) throw new UserInputError(`${email} already has an account.`)
  const user = await ctx.internalAdapter.createUser(
    { name, email, emailVerified: true, role: input.role },
    { method: 'admin' },
  )
  return { userId: user.id, ...(await createInvite(auth, user.id)) }
}

/** A new invite link for an existing user, replacing any earlier one. Also how an admin resets a password. */
export async function createInvite(auth: Auth, userId: string): Promise<{ code: string; expiresAt: Date }> {
  const ctx = await auth.$context
  if (!(await ctx.internalAdapter.findUserById(userId))) throw new UserInputError("That user doesn't exist any more.")
  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + INVITE_DAYS * 86400_000)
  await ctx.internalAdapter.deleteVerificationByIdentifier(INVITE_PREFIX + userId)
  await ctx.internalAdapter.createVerificationValue({
    identifier: INVITE_PREFIX + userId,
    value: hashToken(token),
    expiresAt,
  })
  return { code: `${userId}.${token}`, expiresAt }
}

function parseCode(code: string): { userId: string; token: string } | null {
  const m = /^([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9_-]{43})$/.exec(code)
  return m ? { userId: m[1]!, token: m[2]! } : null
}

function tokenMatches(stored: string, token: string): boolean {
  const a = Buffer.from(stored, 'hex')
  const b = Buffer.from(hashToken(token), 'hex')
  return a.length === b.length && timingSafeEqual(a, b)
}

/** The invited user, if the code is valid and unexpired. Doesn't use the code up. */
export async function checkInvite(auth: Auth, code: string): Promise<{ id: string; name: string; email: string } | null> {
  const parsed = parseCode(code)
  if (!parsed) return null
  const ctx = await auth.$context
  const v = await ctx.internalAdapter.findVerificationValue(INVITE_PREFIX + parsed.userId)
  if (!v || toDate(v.expiresAt).getTime() <= Date.now() || !tokenMatches(v.value, parsed.token)) return null
  const user = await ctx.internalAdapter.findUserById(parsed.userId)
  return user ? { id: user.id, name: user.name, email: user.email } : null
}

/**
 * Sets the password from an invite and uses the invite up. Signs the user out everywhere else, since this is also
 * the password reset path. Returns the email, so the caller can sign them in.
 */
export async function acceptInvite(auth: Auth, code: string, password: string): Promise<{ email: string }> {
  const user = await checkInvite(auth, code)
  if (!user) throw new UserInputError('This invite link has expired or was already used. Ask an admin for a new one.')
  const ctx = await auth.$context
  const { minPasswordLength, maxPasswordLength } = ctx.password.config
  if (password.length < minPasswordLength)
    throw new UserInputError(`Use at least ${minPasswordLength} characters for the password.`)
  if (password.length > maxPasswordLength) throw new UserInputError('That password is too long.')
  // Single use even if two tabs submit at once: only one consume wins.
  const consumed = await ctx.internalAdapter.consumeVerificationValue(INVITE_PREFIX + user.id)
  if (!consumed || !tokenMatches(consumed.value, parseCode(code)!.token)) {
    // An admin issued a newer link between the check and the consume: put that one back, unused. Not if an even
    // newer link exists by now (it replaced this one), and with its original creation time, so a link issued
    // meanwhile still sorts as the newest and stays the one that works.
    if (
      consumed &&
      toDate(consumed.expiresAt).getTime() > Date.now() &&
      !(await ctx.internalAdapter.findVerificationValue(INVITE_PREFIX + user.id))
    )
      await ctx.internalAdapter.createVerificationValue({
        identifier: INVITE_PREFIX + user.id,
        value: consumed.value,
        expiresAt: toDate(consumed.expiresAt),
        createdAt: toDate(consumed.createdAt),
        updatedAt: toDate(consumed.updatedAt ?? consumed.createdAt),
      })
    throw new UserInputError('This invite link has expired or was already used. Ask an admin for a new one.')
  }
  const hash = await ctx.password.hash(password)
  const credential = await ctx.internalAdapter.findCredentialAccount(user.id)
  if (credential) await ctx.internalAdapter.updatePassword(user.id, hash)
  else await ctx.internalAdapter.linkAccount({ userId: user.id, providerId: 'credential', accountId: user.id, password: hash })
  await ctx.internalAdapter.deleteUserSessions(user.id)
  return { email: user.email }
}

/** Applies a role from SSO groups. Never demotes the last admin; returns whether the change was made. */
export async function applySsoRole(auth: Auth, conn: Connection, userId: string, role: Role): Promise<boolean> {
  try {
    await setRole(auth, conn, userId, role)
    return true
  } catch (e) {
    if (e instanceof LastAdminError) return false
    throw e
  }
}
