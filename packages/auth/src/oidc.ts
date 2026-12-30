import { AsyncLocalStorage } from 'node:async_hooks'
import type { BetterAuthOptions, BetterAuthPlugin } from 'better-auth'
import { genericOAuth } from 'better-auth/plugins/generic-oauth'
import type { Role } from './roles'

/**
 * Single sign-on through any OpenID Connect provider (Authentik, Authelia, Keycloak, Google), using Better Auth's
 * generic OAuth plugin (SPEC.md, Authentication). The provider id is always `oidc`, so the callback address to
 * register with the provider is `<PORTALGOO_PUBLIC_URL>/api/auth/callback/oidc`.
 *
 * Group-to-role mapping happens at every sign-in: the profile's groups decide whether the person may sign in at all
 * and, when `adminGroups` is set, whether they're an admin. The decision is made where the profile is seen
 * (`mapProfileToUser`) and applied by the database hooks that run later in the same request; an AsyncLocalStorage
 * scoped to the request carries it between the two.
 */

export const OIDC_PROVIDER_ID = 'oidc'
export const OIDC_CALLBACK_PATH = `/api/auth/callback/${OIDC_PROVIDER_ID}`

export interface OidcSettings {
  /** Shown on the login button: "Sign in with <name>". */
  name: string
  /** Issuer URL; discovery is read from `<issuer>/.well-known/openid-configuration`. */
  issuer: string
  clientId: string
  clientSecret?: string
  scopes: string[]
  /** The profile claim that lists the person's groups. */
  groupsClaim: string
  adminGroups: string[]
  viewerGroups: string[]
  /** Tests only: a discovery URL that isn't under the issuer. */
  discoveryUrl?: string
}

export interface OidcDecision {
  allowed: boolean
  /** The role the groups give, or null when the groups don't decide it (no adminGroups configured). */
  role: Role | null
  groups: string[]
}

/** The groups claim, as a list of strings whatever shape the provider sends (list, single string, missing). */
export function groupsFrom(profile: Record<string, unknown>, claim: string): string[] {
  const v = profile[claim]
  if (Array.isArray(v)) return v.filter((g): g is string => typeof g === 'string')
  if (typeof v === 'string' && v) return [v]
  return []
}

/**
 * Who may sign in and as what:
 * - With no adminGroups and no viewerGroups, anyone the provider signs in may use Portalgoo (the provider is the gate).
 * - Otherwise only members of one of those groups may sign in, every time, so removing someone from the group in
 *   the provider locks them out of Portalgoo at their next sign-in.
 * - With adminGroups set, members are admins and everyone else is a viewer, re-checked at every sign-in.
 */
export function decide(profile: Record<string, unknown>, s: Pick<OidcSettings, 'groupsClaim' | 'adminGroups' | 'viewerGroups'>): OidcDecision {
  const groups = groupsFrom(profile, s.groupsClaim)
  const inAdmin = s.adminGroups.some((g) => groups.includes(g))
  const inViewer = s.viewerGroups.some((g) => groups.includes(g))
  const restricted = s.adminGroups.length > 0 || s.viewerGroups.length > 0
  return {
    allowed: !restricted || inAdmin || inViewer,
    role: s.adminGroups.length > 0 ? (inAdmin ? 'admin' : 'viewer') : null,
    groups,
  }
}

/** Per-request store: set by mapProfileToUser, read by the user and session hooks. */
export const oidcRequest = new AsyncLocalStorage<{ decision?: OidcDecision }>()

export function oidcPlugin(s: OidcSettings): BetterAuthPlugin {
  return genericOAuth({
    config: [
      {
        providerId: OIDC_PROVIDER_ID,
        name: s.name,
        discoveryUrl: s.discoveryUrl ?? `${s.issuer.replace(/\/$/, '')}/.well-known/openid-configuration`,
        clientId: s.clientId,
        clientSecret: s.clientSecret,
        scopes: s.scopes,
        pkce: true,
        mapProfileToUser: (profile) => {
          const store = oidcRequest.getStore()
          if (store) store.decision = decide(profile, s)
          const name = profile.name ?? profile.preferred_username ?? profile.email
          return typeof name === 'string' && name ? { name } : {}
        },
      },
    ],
  }) as unknown as BetterAuthPlugin
}

/**
 * Options merged into Better Auth's when OIDC is on: the hooks that apply the decision, and linking to an existing
 * account with the same email (an invited user signing in by SSO) when the provider has verified that email.
 */
export function oidcOptions(hooks: {
  applyRole: (userId: string, role: Role) => Promise<void>
}): Pick<BetterAuthOptions, 'databaseHooks' | 'account'> {
  return {
    // Links to an existing account only when the provider says the email is verified. No trustedProviders: trusting
    // the provider would link on an unverified email, letting anyone who can edit their own email at the provider
    // take over that Portalgoo account.
    account: { accountLinking: { enabled: true } },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            const decision = oidcRequest.getStore()?.decision
            if (!decision) return // not an SSO sign-in (setup, an invite): leave it alone
            if (!decision.allowed) return false
            return { data: { ...user, role: decision.role ?? 'viewer' } }
          },
        },
      },
      session: {
        create: {
          before: async (session) => {
            const decision = oidcRequest.getStore()?.decision
            if (!decision) return
            if (!decision.allowed) return false
            if (decision.role) await hooks.applyRole(session.userId, decision.role)
          },
        },
      },
    },
  }
}
