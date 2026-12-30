import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

let dir = ''
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('@/lib/server/runtime', () => ({
  runtime: async () => ({
    auth: {
      api: { getSession: async () => ({ user: { id: 'a', name: 'A', email: 'a@example.home', role: 'admin' } }) },
    },
    log: { info: () => {} },
    env: { configDir: dir },
    config: { current: { files: undefined }, reload: async () => {} },
  }),
}))

describe('Settings > History actions', async () => {
  const { checkRetention, saveRetention } = await import('@/app/settings/history/actions')
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'portalgoo-history-'))
    await writeFile(
      join(dir, 'portalgoo.yaml'),
      '# My site\ntitle: Home\nhistory:\n  raw: 2d # minutes\n  medium: 90d\n  long: 365d\n',
    )
  })

  it('checks durations and their order', async () => {
    expect(await checkRetention({ raw: '2d', medium: '90d', long: '52w' })).toBeNull()
    expect(await checkRetention({ raw: '2 days', medium: '90d', long: '365d' })).toMatch(
      /Minute by minute: use a number/,
    )
    expect(await checkRetention({ raw: '1h', medium: '90d', long: '365d' })).toMatch(/at least 2 hours/)
    expect(await checkRetention({ raw: '7d', medium: '3d', long: '365d' })).toMatch(/15-minute history/)
    expect(await checkRetention({ raw: '2d', medium: '90d', long: '30d' })).toMatch(/Hourly history/)
    expect(await checkRetention({ raw: '2d', medium: '90d', long: '600w' })).toMatch(/10 years/)
  })

  it('saves to portalgoo.yaml and keeps the comments', async () => {
    expect(await saveRetention({ raw: '3d', medium: '30d', long: '104w' })).toMatchObject({ ok: true })
    const text = await readFile(join(dir, 'portalgoo.yaml'), 'utf8')
    expect(text).toContain('# My site')
    expect(text).toContain('raw: 3d # minutes')
    expect(text).toContain('medium: 30d')
    expect(text).toContain('long: 104w')
  })

  it('refuses a bad choice without writing', async () => {
    expect(await saveRetention({ raw: '2d', medium: '1d', long: '365d' })).toMatchObject({ ok: false })
    expect(await readFile(join(dir, 'portalgoo.yaml'), 'utf8')).toContain('medium: 90d')
  })
})
