import { beforeEach, describe, expect, it, vi } from 'vitest'

const stored = new Map<string, string>()
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('@/lib/server/runtime', () => ({
  runtime: async () => ({
    auth: { api: { getSession: async () => ({ user: { id: 'a', name: 'A', email: 'a@example.home', role: 'admin' } }) } },
    log: { info: () => {} },
    secrets: {
      list: async () => [...stored.keys()].map((name) => ({ name, source: 'database', updatedAt: 1 })),
      set: async (name: string, value: string) => void stored.set(name, value),
      delete: async (name: string) => stored.delete(name),
    },
  }),
}))

describe('Settings > Keys and passwords actions', async () => {
  const { setSecretAction } = await import('@/app/settings/secrets/actions')
  beforeEach(() => stored.clear())

  it('asks before replacing a stored secret, and replaces when told to', async () => {
    expect(await setSecretAction({ name: 'sonarr_api_key', value: 'one' })).toMatchObject({ ok: true })
    const again = await setSecretAction({ name: 'sonarr_api_key', value: 'two' })
    expect(again).toMatchObject({ ok: false, exists: true })
    expect(stored.get('sonarr_api_key')).toBe('one')
    expect(await setSecretAction({ name: 'sonarr_api_key', value: 'two', replace: true })).toMatchObject({ ok: true })
    expect(stored.get('sonarr_api_key')).toBe('two')
  })

  it("takes the integration forms' long <id>__<option> names, up to 200 characters", async () => {
    const long = `${'a'.repeat(150)}__api_key`
    expect(await setSecretAction({ name: long, value: 'v' })).toMatchObject({ ok: true })
    expect(await setSecretAction({ name: 'a'.repeat(200), value: 'v' })).toMatchObject({ ok: true })
    expect(await setSecretAction({ name: 'a'.repeat(201), value: 'v' })).toMatchObject({ ok: false })
    expect(await setSecretAction({ name: 'Bad-Name', value: 'v' })).toMatchObject({ ok: false })
    expect(await setSecretAction({ name: 'key', value: 'v' })).toMatchObject({ ok: false })
  })
})
