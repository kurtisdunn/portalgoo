import { userCount } from '@portalgoo/auth'
import { redirect } from 'next/navigation'
import { AuthShell } from '@/components/auth-shell'
import { runtime } from '@/lib/server/runtime'
import { SetupForm } from './setup-form'

export const metadata = { title: 'Set up Portalgoo' }

export default async function SetupPage() {
  const rt = await runtime()
  if ((await userCount(rt.conn)) > 0) redirect('/login')
  return (
    <AuthShell
      title="Set up Portalgoo"
      description="Create the admin account. You can add other people and single sign-on later in settings."
    >
      <SetupForm />
    </AuthShell>
  )
}
