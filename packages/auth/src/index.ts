import { secrets } from '@portalgoo/core'
import type { Connection } from '@portalgoo/db'
import { betterAuth, type BetterAuthOptions, type BetterAuthPlugin } from 'better-auth'
import { getMigrations } from 'better-auth/db/migration'
import { oidcOptions, oidcPlugin, oidcRequest, type OidcSettings } from './oidc'
import type { Role } from './roles'
import { applySsoRole } from './users'

export * from './oidc'
export * from './roles'
export * from './users'

/**
 * Better Auth on Portalgoo's own database connection (SPEC.md, Authentication).
 * Tables are prefixed auth_ so they don't clash with anything else in a shared database.
 * Sign-up is closed: the first admin is created by /setup, everyone else by an admin.
 */

export interface AuthSettings {
  conn: Connection
  secretKey: Buffer // PORTALGOO_SECRET_KEY, parsed; a separate key is derived for sessions
  publicUrl: string // PORTALGOO_PUBLIC_URL
  trustedOrigins?: string[]
  plugins?: BetterAuthPlugin[] // e.g. nextCookies() from the web app
  /** Cookie name prefix (PORTALGOO_COOKIE_PREFIX), so dev servers on one hostname don't share sessions. Default "portalgoo". */
  cookiePrefix?: string
  /** Single sign-on, when portalgoo.yaml turns it on and it's fully configured. */
  oidc?: OidcSettings | null
  /** Called when SSO groups would demote the last admin, which is refused. */
  onLastAdminKept?: (userId: string) => void
}

export const SESSION_DAYS = 30
export const DEFAULT_COOKIE_PREFIX = 'portalgoo'

export function authOptions(s: AuthSettings, applyRole?: (userId: string, role: Role) => Promise<void>): BetterAuthOptions {
  const sso = s.oidc && applyRole ? oidcOptions({ applyRole }) : null
  const secure = s.publicUrl.startsWith('https://')
  return {
    appName: 'Portalgoo',
    baseURL: s.publicUrl,
    basePath: '/api/auth',
    secret: secrets.deriveKey(s.secretKey, 'session').toString('base64'),
    trustedOrigins: [s.publicUrl, ...(s.trustedOrigins ?? [])],
    database: { db: s.conn.db, type: s.conn.dialect, casing: 'snake' },
    telemetry: { enabled: false }, // no requests leave the house
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 10,
      maxPasswordLength: 256,
      autoSignIn: true,
    },
    user: {
      modelName: 'auth_user',
      additionalFields: {
        role: { type: 'string', required: false, defaultValue: 'viewer', input: false },
      },
    },
    session: {
      modelName: 'auth_session',
      expiresIn: SESSION_DAYS * 24 * 3600,
      updateAge: 24 * 3600, // rolling: refreshed once a day of use
    },
    account: { modelName: 'auth_account', ...sso?.account },
    databaseHooks: sso?.databaseHooks,
    verification: { modelName: 'auth_verification' },
    rateLimit: {
      enabled: true,
      storage: 'memory', // one web process per install
      window: 60,
      max: 100,
      customRules: {
        // 10 sign-in attempts per address per 15 minutes, then a wait (SPEC.md, Authentication)
        '/sign-in/email': { window: 900, max: 10 },
        // Starting single sign-on only redirects to the provider, which does its own throttling.
        '/sign-in/social': { window: 60, max: 20 },
      },
    },
    advanced: {
      useSecureCookies: secure,
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', secure },
      cookiePrefix: s.cookiePrefix || DEFAULT_COOKIE_PREFIX,
    },
    plugins: [...(s.plugins ?? []), ...(s.oidc ? [oidcPlugin(s.oidc)] : [])],
  }
}

function build(s: AuthSettings) {
  // The SSO hooks change roles through the instance they belong to, so it's referenced lazily.
  // eslint-disable-next-line prefer-const
  let auth: ReturnType<typeof betterAuth>
  const applyRole = async (userId: string, role: Role) => {
    if (!(await applySsoRole(auth as Auth, s.conn, userId, role))) s.onLastAdminKept?.(userId)
  }
  auth = betterAuth(authOptions(s, applyRole))
  // Each HTTP request gets its own store, which carries the SSO decision from the profile to the database hooks.
  const handler = auth.handler
  auth.handler = (req: Request) => oidcRequest.run({}, () => handler(req))
  return auth
}

export function createAuth(s: AuthSettings) {
  return build(s)
}
export type Auth = ReturnType<typeof betterAuth>

/** Creates or updates Better Auth's tables. Safe to run at every start. */
export async function migrateAuth(s: AuthSettings): Promise<string[]> {
  const { toBeCreated, toBeAdded, runMigrations } = await getMigrations(authOptions(s))
  const changed = [...toBeCreated.map((t) => t.table), ...toBeAdded.map((t) => t.table)]
  if (changed.length) await runMigrations()
  return changed
}

export async function userCount(conn: Connection): Promise<number> {
  const db = conn.db as unknown as import('kysely').Kysely<{ auth_user: { id: string } }>
  const r = await db
    .selectFrom('auth_user')
    .select((eb) => eb.fn.countAll<number>().as('n'))
    .executeTakeFirst()
  return Number(r?.n ?? 0)
}

export class SetupClosedError extends Error {
  constructor() {
    super('Portalgoo already has an admin. Sign in instead.')
  }
}

/**
 * The first-run admin. Refuses once any user exists. Two setups racing: the lease lets one through.
 */
export async function createFirstAdmin(
  auth: Auth,
  conn: Connection,
  input: { name: string; email: string; password: string },
): Promise<{ userId: string }> {
  const { acquireLease, releaseLease } = await import('@portalgoo/db')
  const holder = `setup-${Math.random().toString(36).slice(2)}`
  if (!(await acquireLease(conn, 'first-run-setup', holder, 30))) throw new SetupClosedError()
  try {
    if ((await userCount(conn)) > 0) throw new SetupClosedError()
    const ctx = await auth.$context
    const minLength = ctx.password.config.minPasswordLength
    if (input.password.length < minLength) throw new Error(`Use at least ${minLength} characters for the password.`)
    const user = await ctx.internalAdapter.createUser(
      {
        name: input.name.trim(),
        email: input.email.trim().toLowerCase(),
        emailVerified: true,
        role: 'admin',
      },
      { method: 'admin' },
    )
    await ctx.internalAdapter.linkAccount({
      userId: user.id,
      providerId: 'credential',
      accountId: user.id,
      password: await ctx.password.hash(input.password),
    })
    return { userId: user.id }
  } finally {
    await releaseLease(conn, 'first-run-setup', holder)
  }
}
