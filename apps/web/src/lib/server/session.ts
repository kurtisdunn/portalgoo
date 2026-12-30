import 'server-only'
import { roleOf, userCount, type Role } from '@portalgoo/auth'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { runtime } from './runtime'

export interface Viewer {
  id: string
  name: string
  email: string
  role: Role
}

export async function currentViewer(): Promise<Viewer | null> {
  const { auth } = await runtime()
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session) return null
  const u = session.user as typeof session.user & { role?: string }
  return { id: u.id, name: u.name, email: u.email, role: roleOf(u)! }
}

/**
 * Gate for pages. "view": the dashboard (open to anyone when publicView is on). "admin": settings.
 * Sends a fresh install to /setup and anyone without a session to /login.
 */
export async function requirePage(kind: 'view' | 'admin', from = '/'): Promise<Viewer | null> {
  const rt = await runtime()
  if ((await userCount(rt.conn)) === 0) redirect('/setup')
  const viewer = await currentViewer()
  if (kind === 'view' && rt.config.current.config?.settings.auth.publicView) return viewer
  if (!viewer) redirect(`/login?next=${encodeURIComponent(from)}`)
  if (kind === 'admin' && viewer.role !== 'admin') redirect('/?denied=settings')
  return viewer
}

/** Gate for server actions: checks the role again, server-side, whatever the page showed. */
export async function requireAdmin(): Promise<Viewer> {
  const viewer = await currentViewer()
  if (!viewer || viewer.role !== 'admin') throw new Error('Only an admin can change settings.')
  return viewer
}
