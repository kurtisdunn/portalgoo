import { checkInvite } from '@portalgoo/auth'
import Link from 'next/link'
import { AuthShell } from '@/components/auth-shell'
import { runtime } from '@/lib/server/runtime'
import { InviteForm } from './invite-form'

export const metadata = { title: 'Set your password' }

/** Where an invite or password link lands (SPEC.md, Authentication). Public: the code is the credential. */
export default async function InvitePage({ params }: PageProps<'/invite/[code]'>) {
  const { code } = await params
  const rt = await runtime()
  const user = await checkInvite(rt.auth, decodeURIComponent(code))
  const title = rt.config.current.config?.settings.title ?? 'Portalgoo'
  if (!user)
    return (
      <AuthShell title="This link doesn't work" description="It has expired or was already used.">
        <p className="text-sm">
          Ask an admin for a new one, or{' '}
          <Link href="/login" className="underline">
            sign in
          </Link>{' '}
          if you already have a password.
        </p>
      </AuthShell>
    )
  return (
    <AuthShell
      title={`Welcome to ${title}, ${user.name}`}
      description="Choose a password to finish setting up your account."
    >
      <InviteForm code={decodeURIComponent(code)} email={user.email} />
    </AuthShell>
  )
}
