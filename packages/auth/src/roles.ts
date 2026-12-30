export type Role = 'admin' | 'viewer'

export function roleOf(user: { role?: unknown } | null | undefined): Role | null {
  if (!user) return null
  return user.role === 'admin' ? 'admin' : 'viewer'
}
