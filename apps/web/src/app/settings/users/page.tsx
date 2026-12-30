import { PageHeader } from '../page-header'
import { listUsers, OIDC_CALLBACK_PATH } from '@portalgoo/auth'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { runtime } from '@/lib/server/runtime'
import { requirePage } from '@/lib/server/session'
import { InviteButton, UserActions } from './user-controls'

export const metadata = { title: 'Users' }

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

export default async function UsersSettingsPage() {
  // Each settings page gates itself: the layout's check can be skipped on client navigations (CLAUDE.md).
  const me = await requirePage('admin', '/settings/users')
  const rt = await runtime()
  const users = await listUsers(rt.conn)
  const admins = users.filter((u) => u.role === 'admin').length
  const oidcConfig = rt.config.current.config?.settings.auth.oidc
  const { settings: sso, problem } = rt.oidc
  return (
    <div className="space-y-8">
      <PageHeader title="Users" action={<InviteButton />}>
        Everyone who can sign in. Admins can change settings; viewers can look at the dashboard and machines but
        can&apos;t change anything.
      </PageHeader>

      <ul className="divide-y overflow-hidden rounded-xl border">
        {users.map((u) => {
          const how = [u.password && 'a password', u.sso && 'single sign-on'].filter(Boolean).join(' or ')
          return (
            <li key={u.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span
                  aria-hidden
                  className="bg-secondary text-secondary-foreground flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-medium"
                >
                  {(u.name.trim()[0] ?? '?').toUpperCase()}
                </span>
                <div className="min-w-0">
                  <p className="flex items-baseline gap-2 text-sm font-medium">
                    <span className="truncate">{u.name}</span>
                    {u.id === me?.id && <span className="text-muted-foreground shrink-0 text-xs font-normal">You</span>}
                  </p>
                  <p className="text-muted-foreground truncate text-xs">{u.email}</p>
                  <p className="text-muted-foreground truncate text-xs">
                    {u.invite ? (
                      <span className="text-foreground">Invited, link works until {dateFmt.format(u.invite.expiresAt)}</span>
                    ) : how ? (
                      `Signs in with ${how}`
                    ) : (
                      <span className="text-foreground">Can&apos;t sign in yet: send a password link</span>
                    )}
                  </p>
                </div>
              </div>
              <UserActions
                id={u.id}
                name={u.name}
                role={u.role}
                lastAdmin={u.role === 'admin' && admins <= 1}
                self={u.id === me?.id}
              />
            </li>
          )
        })}
      </ul>

      <Card>
        <CardHeader>
          <CardTitle>Single sign-on</CardTitle>
          <CardDescription>
            Let people sign in with an account they already have, like Authentik, Authelia, Keycloak or Google. Turned
            on in portalgoo.yaml under <code>auth.oidc</code>.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {problem && (
            <Alert variant="destructive">
              <AlertDescription>{problem}</AlertDescription>
            </Alert>
          )}
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">Status</dt>
            <dd>{sso ? `On: "Sign in with ${sso.name}"` : oidcConfig?.enabled ? 'Not working (see above)' : 'Off'}</dd>
            <dt className="text-muted-foreground">Callback address</dt>
            <dd className="break-all font-mono text-xs">
              {rt.env.publicUrl}
              {OIDC_CALLBACK_PATH}
            </dd>
            {oidcConfig?.enabled && (
              <>
                <dt className="text-muted-foreground">Issuer</dt>
                <dd className="break-all">{oidcConfig.issuer ?? 'not set'}</dd>
                <dt className="text-muted-foreground">Admin groups</dt>
                <dd>{oidcConfig.adminGroups.join(', ') || 'none: roles are set here'}</dd>
                <dt className="text-muted-foreground">Viewer groups</dt>
                <dd>
                  {oidcConfig.viewerGroups.join(', ') ||
                    (oidcConfig.adminGroups.length
                      ? 'none: only admin groups may sign in'
                      : 'none: anyone the provider signs in')}
                </dd>
              </>
            )}
          </dl>
        </CardContent>
      </Card>
    </div>
  )
}
