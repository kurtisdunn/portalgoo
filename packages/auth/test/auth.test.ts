import { secrets } from '@portalgoo/core'
import { connect, dropPortalgooTables, migrateToLatest, type Connection } from '@portalgoo/db'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createAuth, createFirstAdmin, migrateAuth, roleOf, SetupClosedError, userCount, type Auth } from '../src'

const URL = process.env.TEST_DATABASE_URL ?? 'file::memory:'
/** Better Auth's tables; Portalgoo's own come from dropPortalgooTables, so new migrations never leave strays. */
const AUTH_TABLES = ['auth_session', 'auth_account', 'auth_verification', 'auth_user']
let conn: Connection
let auth: Auth
const settings = () => ({
  conn,
  secretKey: secrets.parseKey(secrets.generateKey()),
  publicUrl: 'http://localhost:3000',
})

async function dropAll() {
  for (const t of AUTH_TABLES) await conn.db.schema.dropTable(t).ifExists().execute()
  await dropPortalgooTables(conn)
}

beforeAll(async () => {
  conn = connect(URL)
  await dropAll()
  await migrateToLatest(conn)
  const s = settings()
  expect(await migrateAuth(s)).toEqual(
    expect.arrayContaining(['auth_user', 'auth_session', 'auth_account', 'auth_verification']),
  )
  expect(await migrateAuth(s)).toEqual([]) // second run: nothing to do
  auth = createAuth(s)
})
afterAll(async () => {
  await dropAll()
  await conn.destroy()
})

const signIn = (email: string, password: string, ip = '10.0.0.1') =>
  auth.handler(
    new Request('http://localhost:3000/api/auth/sign-in/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, origin: 'http://localhost:3000' },
      body: JSON.stringify({ email, password }),
    }),
  )

describe(`auth (${URL.split(':')[0]})`, () => {
  it('creates the first admin once', async () => {
    expect(await userCount(conn)).toBe(0)
    await expect(
      createFirstAdmin(auth, conn, { name: 'Alex', email: 'alex@example.home', password: 'short' }),
    ).rejects.toThrow(/at least 10/)
    expect(await userCount(conn)).toBe(0)
    await createFirstAdmin(auth, conn, { name: 'Alex', email: 'Alex@Example.home', password: 'correct horse battery' })
    expect(await userCount(conn)).toBe(1)
    await expect(
      createFirstAdmin(auth, conn, { name: 'X', email: 'x@example.home', password: 'another long one' }),
    ).rejects.toBeInstanceOf(SetupClosedError)
  })

  it('signs in with the password and sets a session cookie with the right attributes', async () => {
    const res = await signIn('alex@example.home', 'correct horse battery')
    expect(res.status).toBe(200)
    const cookie = res.headers.get('set-cookie') ?? ''
    expect(cookie).toMatch(/portalgoo\.session_token=/)
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toMatch(/SameSite=Lax/i)
    const session = await auth.api.getSession({ headers: new Headers({ cookie: cookie.split(';')[0]! }) })
    expect(session?.user.email).toBe('alex@example.home')
    expect(roleOf(session?.user as { role?: string })).toBe('admin')
  })

  it('uses its own cookie prefix when given one, so dev servers on one hostname keep separate sessions', async () => {
    const other = createAuth({ ...settings(), cookiePrefix: 'portalgoo-frontend' })
    const res = await other.handler(
      new Request('http://localhost:3000/api/auth/sign-in/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.9', origin: 'http://localhost:3000' },
        body: JSON.stringify({ email: 'alex@example.home', password: 'correct horse battery' }),
      }),
    )
    expect(res.status).toBe(200)
    const cookie = res.headers.get('set-cookie') ?? ''
    expect(cookie).toMatch(/portalgoo-frontend\.session_token=/)
    expect(cookie).not.toMatch(/(^|[ ,])portalgoo\.session_token=/)
    const header = new Headers({ cookie: cookie.split(';')[0]! })
    expect((await other.api.getSession({ headers: header }))?.user.email).toBe('alex@example.home')
  })

  it('refuses a wrong password and closed sign-up', async () => {
    expect((await signIn('alex@example.home', 'wrong password!', '10.0.0.2')).status).toBe(401)
    const res = await auth.handler(
      new Request('http://localhost:3000/api/auth/sign-up/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({ email: 'new@example.home', password: 'some long password', name: 'New' }),
      }),
    )
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(await userCount(conn)).toBe(1)
  })

  it('throttles sign-in after 10 attempts from one address', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 11; i++)
      statuses.push((await signIn('alex@example.home', 'wrong password!', '10.9.9.9')).status)
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true)
    expect(statuses[10]).toBe(429)
    expect((await signIn('alex@example.home', 'correct horse battery', '10.9.9.10')).status).toBe(200) // other addresses unaffected
  })
})
