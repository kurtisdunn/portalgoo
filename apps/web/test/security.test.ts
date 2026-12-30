import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// ------------------------------------------------------------------------------------------- CSP (proxy.ts)

describe('content security policy', async () => {
  const { config, contentSecurityPolicy, proxy } = await import('@/proxy')

  it('sets a fresh nonce on every page response, with no unsafe-inline for scripts', () => {
    const a = proxy(new NextRequest('http://localhost:3000/'))
    const b = proxy(new NextRequest('http://localhost:3000/settings/users'))
    const csp = a.headers.get('content-security-policy')!
    const nonce = /'nonce-([^']+)'/.exec(csp)?.[1]
    expect(nonce).toMatch(/^[A-Za-z0-9+/=]{24,}$/)
    expect(b.headers.get('content-security-policy')).not.toContain(nonce)
    const scriptSrc = csp.split(';').find((d) => d.trim().startsWith('script-src '))!
    expect(scriptSrc).toContain(`'nonce-${nonce}'`)
    expect(scriptSrc).not.toContain('unsafe-inline')
    expect(csp).toContain(`style-src 'self' https://fonts.googleapis.com 'nonce-${nonce}'`)
    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain("img-src 'self' data:")
    expect(csp).toContain("font-src 'self' https://fonts.gstatic.com;")
    expect(csp).toContain("object-src 'none'")
    // Next reads the nonce from the request's CSP header; the layout reads x-nonce.
    expect(a.headers.get('x-middleware-request-x-nonce')).toBe(nonce)
    expect(a.headers.get('x-middleware-request-content-security-policy')).toBe(csp)
  })

  it('allows eval only in development, and upgrades requests only behind https', () => {
    expect(contentSecurityPolicy('n', { dev: false, https: false })).not.toContain('unsafe-eval')
    expect(contentSecurityPolicy('n', { dev: true, https: false })).toContain("'unsafe-eval'")
    // Turbopack's dev server injects un-nonced <style> elements; production keeps nonce-only styles.
    expect(contentSecurityPolicy('n', { dev: true, https: false })).toContain("style-src 'self' https://fonts.googleapis.com 'unsafe-inline'")
    expect(contentSecurityPolicy('n', { dev: false, https: false })).toContain("style-src 'self' https://fonts.googleapis.com 'nonce-n'")
    expect(contentSecurityPolicy('n', { dev: false, https: false })).not.toContain('upgrade-insecure-requests')
    expect(contentSecurityPolicy('n', { dev: false, https: true })).toContain('upgrade-insecure-requests')
    const viaProxy = proxy(new NextRequest('http://portalgoo:3000/', { headers: { 'x-forwarded-proto': 'https' } }))
    expect(viaProxy.headers.get('content-security-policy')).toContain('upgrade-insecure-requests')
  })

  it('covers pages but not API routes, fonts or built assets', () => {
    const re = new RegExp(`^${config.matcher[0]!.source}$`)
    for (const p of ['/', '/login', '/settings/users', '/invite/abc.def']) expect(re.test(p)).toBe(true)
    for (const p of [
      '/api/auth/callback/oidc',
      '/_next/static/x.js',
      '/fonts/Nunito-400.woff2',
      '/schema/portalgoo.json',
      '/icons/integrations/sonarr.svg',
      '/plugins/example-pack/buoy.svg',
      '/assets/logo.png',
      '/theme.css',
    ])
      expect(re.test(p)).toBe(false)
  })
})

// ------------------------------------------------------------------------------------------- admin-only actions

const viewer = { current: null as null | { id: string; name: string; email: string; role: string } }
const calls: string[] = []
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('@/lib/server/runtime', () => ({
  runtime: async () => ({
    auth: { api: { getSession: async () => (viewer.current ? { user: viewer.current } : null) } },
    conn: {},
    env: { publicUrl: 'http://localhost:3000', configDir: '/nonexistent' },
    config: { current: { writable: true, config: null } },
    log: { info: () => {} },
    secrets: {
      list: async () => [],
      set: async () => void calls.push('setSecret'),
      delete: async () => (calls.push('deleteSecret'), true),
    },
  }),
}))
vi.mock('@portalgoo/auth', async (orig) => {
  const real = await orig<typeof import('@portalgoo/auth')>()
  const spy = (name: string) => async () => {
    calls.push(name)
    return { userId: 'u', code: 'c', expiresAt: new Date() }
  }
  return {
    ...real,
    inviteUser: spy('inviteUser'),
    createInvite: spy('createInvite'),
    setRole: spy('setRole'),
    removeUser: spy('removeUser'),
  }
})
vi.mock('@portalgoo/core/fonts', async (orig) => {
  const real = await orig<typeof import('@portalgoo/core/fonts')>()
  return {
    ...real,
    saveFont: async () => (
      calls.push('saveFont'),
      { family: 'X', file: 'X-400.woff2', weight: 400, style: 'normal', bytes: 1 }
    ),
    deleteFont: async () => void calls.push('deleteFont'),
  }
})

describe('admin-only actions', async () => {
  const users = await import('@/app/settings/users/actions')
  const fonts = await import('@/app/settings/fonts/actions')
  const secrets = await import('@/app/settings/secrets/actions')
  const font = () => {
    const f = new FormData()
    f.set('file', new File([new Uint8Array(10)], 'x.woff2'))
    return f
  }
  const everyAction = () => [
    users.inviteAction({ name: 'X', email: 'x@example.home', role: 'admin' }),
    users.newLinkAction('u'),
    users.setRoleAction('u', 'admin'),
    users.removeAction('u'),
    fonts.uploadFont(font()),
    fonts.removeFont('X-400.woff2'),
    secrets.setSecretAction({ name: 'sonarr_api_key', value: 'v' }),
    secrets.deleteSecretAction('sonarr_api_key'),
  ]
  beforeEach(() => void (calls.length = 0))

  it('refuses a viewer, and someone signed out, before doing anything', async () => {
    for (const who of [{ id: 'v', name: 'V', email: 'v@example.home', role: 'viewer' }, null]) {
      viewer.current = who
      for (const p of everyAction()) await expect(p).rejects.toThrow(/Only an admin/)
    }
    expect(calls).toEqual([])
  })

  it('lets an admin through', async () => {
    viewer.current = { id: 'a', name: 'A', email: 'a@example.home', role: 'admin' }
    const results = await Promise.all(everyAction())
    expect(results.every((r) => r.ok)).toBe(true)
    expect(calls.sort()).toEqual([
      'createInvite',
      'deleteFont',
      'deleteSecret',
      'inviteUser',
      'removeUser',
      'saveFont',
      'setRole',
      'setSecret',
    ])
  })
})
