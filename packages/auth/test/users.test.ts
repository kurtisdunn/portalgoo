import { secrets } from '@portalgoo/core'
import { connect, dropPortalgooTables, migrateToLatest, type Connection } from '@portalgoo/db'
import { createSign, generateKeyPairSync } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  acceptInvite,
  checkInvite,
  createAuth,
  createFirstAdmin,
  createInvite,
  decide,
  inviteUser,
  LastAdminError,
  listUsers,
  migrateAuth,
  removeUser,
  setRole,
  UserInputError,
  type Auth,
  type AuthSettings,
} from '../src'

const URL_ = process.env.TEST_DATABASE_URL ?? 'file::memory:'
const ORIGIN = 'http://localhost:3000'
/** Better Auth's tables; Portalgoo's own come from dropPortalgooTables, so new migrations never leave strays. */
const AUTH_TABLES = ['auth_session', 'auth_account', 'auth_verification', 'auth_user']

// ------------------------------------------------------------------------------------------- a mock provider

/** Profiles by authorization code: the test picks who "signs in" at the provider by the code it sends back. */
const profiles: Record<string, Record<string, unknown>> = {}
/** The nonce Portalgoo sent with each authorization request, echoed in that sign-in's ID token as a real provider does. */
const nonces: Record<string, string> = {}
let idp: Server
let idpUrl = ''
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...keys.publicKey.export({ format: 'jwk' }), kid: 'test', alg: 'RS256', use: 'sig' }

function idToken(claims: Record<string, unknown>): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const body = `${b64({ alg: 'RS256', typ: 'JWT', kid: 'test' })}.${b64(claims)}`
  return `${body}.${createSign('RSA-SHA256').update(body).sign(keys.privateKey).toString('base64url')}`
}

function startIdp(): Promise<void> {
  idp = createServer((req, res) => {
    const url = new URL(req.url ?? '/', idpUrl)
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    if (url.pathname === '/.well-known/openid-configuration')
      return json(200, {
        issuer: idpUrl,
        authorization_endpoint: `${idpUrl}/authorize`,
        token_endpoint: `${idpUrl}/token`,
        userinfo_endpoint: `${idpUrl}/userinfo`,
        jwks_uri: `${idpUrl}/jwks`,
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
      })
    if (url.pathname === '/jwks') return json(200, { keys: [jwk] })
    if (url.pathname === '/token') {
      let body = ''
      req.on('data', (c) => (body += c))
      req.on('end', () => {
        const code = new URLSearchParams(body).get('code') ?? ''
        const p = profiles[code]
        if (!p) return json(400, { error: 'invalid_grant' })
        const now = Math.floor(Date.now() / 1000)
        json(200, {
          access_token: `at-${code}`,
          token_type: 'Bearer',
          expires_in: 3600,
          id_token: idToken({
            iss: idpUrl,
            aud: 'portalgoo',
            sub: p.sub,
            iat: now,
            exp: now + 300,
            nonce: nonces[code],
            ...p,
          }),
        })
      })
      return
    }
    if (url.pathname === '/userinfo') {
      const code = (req.headers.authorization ?? '').replace(/^Bearer at-/, '')
      const p = profiles[code]
      return p ? json(200, p) : json(401, { error: 'invalid_token' })
    }
    json(404, {})
  })
  return new Promise((resolve) =>
    idp.listen(0, '127.0.0.1', () => {
      idpUrl = `http://127.0.0.1:${(idp.address() as AddressInfo).port}`
      resolve()
    }),
  )
}

// ------------------------------------------------------------------------------------------- setup

let conn: Connection
let auth: Auth // passwords only
let sso: Auth // with OIDC; adminGroups: portalgoo-admins, viewerGroups: family
let adminId = ''
const kept: string[] = []

async function dropAll() {
  for (const t of AUTH_TABLES) await conn.db.schema.dropTable(t).ifExists().execute()
  await dropPortalgooTables(conn)
}

beforeAll(async () => {
  await startIdp()
  conn = connect(URL_)
  await dropAll()
  await migrateToLatest(conn)
  const base: AuthSettings = { conn, secretKey: secrets.parseKey(secrets.generateKey()), publicUrl: ORIGIN }
  await migrateAuth(base)
  auth = createAuth(base)
  sso = createAuth({
    ...base,
    oidc: {
      name: 'Test SSO',
      issuer: idpUrl,
      clientId: 'portalgoo',
      clientSecret: 'client-secret',
      scopes: ['openid', 'profile', 'email', 'groups'],
      groupsClaim: 'groups',
      adminGroups: ['portalgoo-admins'],
      viewerGroups: ['family'],
    },
    onLastAdminKept: (id) => kept.push(id),
  })
  adminId = (
    await createFirstAdmin(auth, conn, {
      name: 'Admin',
      email: 'admin@example.home',
      password: 'correct horse battery',
    })
  ).userId
})
afterAll(async () => {
  await dropAll()
  await conn.destroy()
  await new Promise((r) => idp.close(r))
})

const signIn = (a: Auth, email: string, password: string) =>
  a.handler(
    new Request(`${ORIGIN}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.1.0.1', origin: ORIGIN },
      body: JSON.stringify({ email, password }),
    }),
  )

const cookieHeader = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0]!)
    .filter((c) => !c.endsWith('='))
    .join('; ')

/** Starts SSO sign-in like the login button does; returns the state the provider would send back and the cookies. */
async function startSso(code: string) {
  const res = await sso.handler(
    new Request(`${ORIGIN}/api/auth/sign-in/social`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN },
      body: JSON.stringify({ provider: 'oidc', callbackURL: '/', errorCallbackURL: '/login' }),
    }),
  )
  expect(res.status).toBe(200)
  const { url } = (await res.json()) as { url: string }
  const authorize = new URL(url)
  expect(authorize.origin + authorize.pathname).toBe(`${idpUrl}/authorize`)
  expect(authorize.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/auth/callback/oidc`)
  nonces[code] = authorize.searchParams.get('nonce') ?? ''
  return { state: authorize.searchParams.get('state')!, cookies: cookieHeader(res) }
}

const callback = (query: string, cookies: string) =>
  sso.handler(new Request(`${ORIGIN}/api/auth/callback/oidc?${query}`, { headers: { cookie: cookies } }))

const sessionOf = async (res: Response) => {
  const token = res.headers
    .getSetCookie()
    .find((c) => c.startsWith('portalgoo.session_token=') && !c.startsWith('portalgoo.session_token=;'))
  if (!token) return null
  return sso.api.getSession({ headers: new Headers({ cookie: token.split(';')[0]! }) })
}

const roleById = async (id: string) => (await listUsers(conn)).find((u) => u.id === id)?.role

// ------------------------------------------------------------------------------------------- users

describe(`users (${URL_.split(':')[0]})`, () => {
  let viewerId = ''
  let code = ''

  it('invites a user: account made, no password yet, invite pending', async () => {
    const r = await inviteUser(auth, { name: 'Beth', email: 'Beth@Example.home', role: 'viewer' })
    viewerId = r.userId
    code = r.code
    const beth = (await listUsers(conn)).find((u) => u.id === viewerId)!
    expect(beth).toMatchObject({ email: 'beth@example.home', role: 'viewer', password: false, sso: false })
    expect(beth.invite?.expiresAt.getTime()).toBeGreaterThan(Date.now())
    await expect(inviteUser(auth, { name: 'B', email: 'beth@example.home', role: 'viewer' })).rejects.toBeInstanceOf(
      UserInputError,
    )
    await expect(inviteUser(auth, { name: 'B', email: 'not-an-email', role: 'viewer' })).rejects.toThrow(/email/)
  })

  it('accepts the invite once, with a long enough password', async () => {
    expect(await checkInvite(auth, code)).toMatchObject({ id: viewerId, email: 'beth@example.home' })
    expect(await checkInvite(auth, code.slice(0, -2) + 'AA')).toBeNull()
    expect(await checkInvite(auth, 'garbage')).toBeNull()
    await expect(acceptInvite(auth, code, 'short')).rejects.toThrow(/at least 10/)
    expect(await acceptInvite(auth, code, 'beths own password')).toEqual({ email: 'beth@example.home' })
    expect((await signIn(auth, 'beth@example.home', 'beths own password')).status).toBe(200)
    await expect(acceptInvite(auth, code, 'another password!')).rejects.toBeInstanceOf(UserInputError)
    const beth = (await listUsers(conn)).find((u) => u.id === viewerId)!
    expect(beth).toMatchObject({ password: true, invite: null })
  })

  it('a new link resets the password and replaces the old link', async () => {
    const first = await createInvite(auth, viewerId)
    const second = await createInvite(auth, viewerId)
    expect(await checkInvite(auth, first.code)).toBeNull()
    await acceptInvite(auth, second.code, 'a brand new password')
    expect((await signIn(auth, 'beth@example.home', 'beths own password')).status).toBe(401)
    expect((await signIn(auth, 'beth@example.home', 'a brand new password')).status).toBe(200)
  })

  it('an old link used while a new one is issued leaves the new one working', async () => {
    const first = await createInvite(auth, viewerId)
    const adapter = (await auth.$context).internalAdapter
    const consume = adapter.consumeVerificationValue
    let second: { code: string } | undefined
    // The admin issues a new link between the old link's check and its consume.
    adapter.consumeVerificationValue = async (identifier: string) => {
      adapter.consumeVerificationValue = consume
      second = await createInvite(auth, viewerId)
      return consume(identifier)
    }
    try {
      await expect(acceptInvite(auth, first.code, 'raced password!')).rejects.toBeInstanceOf(UserInputError)
    } finally {
      adapter.consumeVerificationValue = consume
    }
    expect(await checkInvite(auth, second!.code)).not.toBeNull()
    await acceptInvite(auth, second!.code, 'a brand new password')
  })

  it('a link put back after a race never outlives one issued after it', async () => {
    const first = await createInvite(auth, viewerId)
    const adapter = (await auth.$context).internalAdapter
    const consume = adapter.consumeVerificationValue
    let third: { code: string } | undefined
    // B is issued before the consume (and taken by it), C after it, before B would be put back.
    adapter.consumeVerificationValue = async (identifier: string) => {
      adapter.consumeVerificationValue = consume
      const second = await createInvite(auth, viewerId)
      const taken = await consume(identifier)
      third = await createInvite(auth, viewerId)
      expect(await checkInvite(auth, second.code)).toBeNull()
      return taken
    }
    try {
      await expect(acceptInvite(auth, first.code, 'raced password!')).rejects.toBeInstanceOf(UserInputError)
    } finally {
      adapter.consumeVerificationValue = consume
    }
    expect(await checkInvite(auth, third!.code)).not.toBeNull()
    await acceptInvite(auth, third!.code, 'a brand new password')
  })

  it('never demotes or removes the last admin', async () => {
    await expect(setRole(auth, conn, adminId, 'viewer')).rejects.toBeInstanceOf(LastAdminError)
    await expect(removeUser(auth, conn, adminId)).rejects.toBeInstanceOf(LastAdminError)
    expect(await roleById(adminId)).toBe('admin')
    // With a second admin, the first can step down; then the second is the last one.
    await setRole(auth, conn, viewerId, 'admin')
    await setRole(auth, conn, adminId, 'viewer')
    expect(await roleById(adminId)).toBe('viewer')
    await expect(setRole(auth, conn, viewerId, 'viewer')).rejects.toBeInstanceOf(LastAdminError)
    await setRole(auth, conn, adminId, 'admin')
    await setRole(auth, conn, viewerId, 'viewer')
  })

  it('removes a user with their sessions and sign-in methods', async () => {
    const res = await signIn(auth, 'beth@example.home', 'a brand new password')
    const cookie = cookieHeader(res)
    expect(await auth.api.getSession({ headers: new Headers({ cookie }) })).not.toBeNull()
    await removeUser(auth, conn, viewerId)
    expect((await listUsers(conn)).map((u) => u.id)).toEqual([adminId])
    expect(await auth.api.getSession({ headers: new Headers({ cookie }) })).toBeNull()
    expect((await signIn(auth, 'beth@example.home', 'a brand new password')).status).toBe(401)
  })
})

// ------------------------------------------------------------------------------------------- single sign-on

describe(`single sign-on (${URL_.split(':')[0]})`, () => {
  it('maps groups to roles', () => {
    const s = { groupsClaim: 'groups', adminGroups: ['ops'], viewerGroups: ['family'] }
    expect(decide({ groups: ['ops'] }, s)).toMatchObject({ allowed: true, role: 'admin' })
    expect(decide({ groups: ['family'] }, s)).toMatchObject({ allowed: true, role: 'viewer' })
    expect(decide({ groups: ['other'] }, s)).toMatchObject({ allowed: false })
    expect(decide({}, s)).toMatchObject({ allowed: false })
    expect(decide({ groups: 'ops' }, s)).toMatchObject({ allowed: true, role: 'admin' })
    const open = { groupsClaim: 'groups', adminGroups: [], viewerGroups: [] }
    expect(decide({}, open)).toEqual({ allowed: true, role: null, groups: [] })
  })

  it('rejects a callback whose state is wrong, missing, or not from this browser', async () => {
    profiles['code-robin'] = {
      sub: 'robin',
      email: 'robin@example.home',
      email_verified: true,
      name: 'Robin',
      groups: ['family'],
    }
    const { state, cookies } = await startSso('code-robin')
    for (const [query, jar] of [
      [`code=code-robin&state=not-the-state`, cookies],
      [`code=code-robin`, cookies],
      [`code=code-robin&state=${encodeURIComponent(state)}`, ''], // right state, but no state cookie: another browser
    ] as const) {
      const res = await callback(query, jar)
      expect(res.status).toBe(302)
      expect(res.headers.get('location')).toMatch(/error=/)
      expect(await sessionOf(res)).toBeNull()
    }
    expect((await listUsers(conn)).some((u) => u.email === 'robin@example.home')).toBe(false)
  })

  it('signs in a family member as a viewer, creating the account', async () => {
    const { state, cookies } = await startSso('code-robin')
    const res = await callback(`code=code-robin&state=${encodeURIComponent(state)}`, cookies)
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/')
    const session = await sessionOf(res)
    expect(session?.user.email).toBe('robin@example.home')
    const robin = (await listUsers(conn)).find((u) => u.email === 'robin@example.home')!
    expect(robin).toMatchObject({ role: 'viewer', sso: true, password: false })
  })

  it('refuses someone in neither group, and makes no account', async () => {
    profiles['code-stranger'] = {
      sub: 'stranger',
      email: 'stranger@example.home',
      email_verified: true,
      groups: ['other'],
    }
    const { state, cookies } = await startSso('code-stranger')
    const res = await callback(`code=code-stranger&state=${encodeURIComponent(state)}`, cookies)
    expect(res.headers.get('location')).toMatch(/^\/login\?error=/)
    expect(await sessionOf(res)).toBeNull()
    expect((await listUsers(conn)).some((u) => u.email === 'stranger@example.home')).toBe(false)
  })

  it('re-checks groups at every sign-in: promotion, demotion, lock-out', async () => {
    const robin = (await listUsers(conn)).find((u) => u.email === 'robin@example.home')!
    const signInAs = async (groups: string[]) => {
      profiles['code-robin'] = { ...profiles['code-robin'], groups }
      const { state, cookies } = await startSso('code-robin')
      return callback(`code=code-robin&state=${encodeURIComponent(state)}`, cookies)
    }
    expect(await sessionOf(await signInAs(['family', 'portalgoo-admins']))).not.toBeNull()
    expect(await roleById(robin.id)).toBe('admin')
    expect(await sessionOf(await signInAs(['family']))).not.toBeNull()
    expect(await roleById(robin.id)).toBe('viewer')
    expect(await sessionOf(await signInAs([]))).toBeNull()
  })

  it("won't link an existing account on an email the provider hasn't verified", async () => {
    profiles['code-impostor'] = {
      sub: 'impostor',
      email: 'admin@example.home',
      email_verified: false,
      groups: ['family'],
    }
    const { state, cookies } = await startSso('code-impostor')
    const res = await callback(`code=code-impostor&state=${encodeURIComponent(state)}`, cookies)
    expect(res.headers.get('location')).toMatch(/error=/)
    expect(await sessionOf(res)).toBeNull()
    expect((await listUsers(conn)).find((u) => u.id === adminId)).toMatchObject({ sso: false })
  })

  it('links an invited account by email, and never demotes the last admin', async () => {
    // The first admin signs in by SSO without the admin group: they keep admin, since they're the only one.
    profiles['code-admin'] = { sub: 'admin-sub', email: 'admin@example.home', email_verified: true, groups: ['family'] }
    const { state, cookies } = await startSso('code-admin')
    const res = await callback(`code=code-admin&state=${encodeURIComponent(state)}`, cookies)
    expect((await sessionOf(res))?.user.id).toBe(adminId)
    expect(await roleById(adminId)).toBe('admin')
    expect(kept).toContain(adminId)
    expect((await listUsers(conn)).find((u) => u.id === adminId)).toMatchObject({ sso: true, password: true })
  })
})
