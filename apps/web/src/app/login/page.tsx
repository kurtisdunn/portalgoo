import { userCount } from '@portalgoo/auth'
import { redirect } from 'next/navigation'
import { AuthShell } from '@/components/auth-shell'
import { runtime } from '@/lib/server/runtime'
import { currentViewer } from '@/lib/server/session'
import { LoginForm } from './login-form'

export const metadata = { title: 'Sign in' }

export default async function LoginPage({ searchParams }: PageProps<'/login'>) {
  const rt = await runtime()
  if ((await userCount(rt.conn)) === 0) redirect('/setup')
  if (await currentViewer()) redirect('/')
  const { next, error } = await searchParams
  const title = rt.config.current.config?.settings.title ?? 'Portalgoo'
  const sso = rt.oidc.settings
  return (
    <AuthShell title={`Sign in to ${title}`} description="Use the account an admin made for you.">
      <LoginForm
        next={typeof next === 'string' ? next : undefined}
        sso={sso ? { name: sso.name } : null}
        ssoError={typeof error === 'string' ? error : undefined}
      />
    </AuthShell>
  )
}
