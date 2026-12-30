import { loadConfig, type PortalgooConfig } from '@portalgoo/core/config'
import { connect, migrateToLatest, type Connection } from '@portalgoo/db'
import { cp, mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

let dir = ''
let conn: Connection
const current: { config: PortalgooConfig | null; files: unknown; writable: boolean } = { config: null, files: null, writable: true }
const reload = async () => {
  const r = await loadConfig(dir, {})
  if (!r.ok) throw new Error(r.problems.map((p) => `${p.file}: ${p.message}`).join('; '))
  current.config = r.config
  current.files = r.files
}

vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('@/lib/server/runtime', () => ({
  runtime: async () => ({
    auth: { api: { getSession: async () => ({ user: { id: 'a', name: 'A', email: 'a@example.home', role: 'admin' } }) } },
    log: { info: () => {}, warn: () => {} },
    env: { configDir: dir },
    conn,
    config: { current, reload },
  }),
}))

const example = fileURLToPath(new URL('../../../config.example', import.meta.url))

describe('setup wizard actions', async () => {
  const a = await import('@/app/welcome/actions')
  beforeAll(async () => {
    conn = connect('file::memory:')
    await migrateToLatest(conn)
  })
  afterAll(() => conn.destroy())
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'portalgoo-welcome-'))
    await cp(example, dir, { recursive: true })
    await reload()
  })

  it('remembers the step and what was done, and an install without a record counts as finished', async () => {
    expect((await a.readWizard()).finished).toBe(true)
    const { setState } = await import('@portalgoo/db')
    await setState(conn, 'setup.wizard', JSON.stringify({ step: 'basics', finished: false, completed: [] })) // as /setup does
    const s = await a.goToStep('import', 'basics')
    expect(s).toEqual({ step: 'import', finished: false, completed: ['basics'] })
    expect(await a.readWizard()).toEqual(s)
    expect((await a.goToStep('done')).finished).toBe(true)
  })

  it('saves the basics into portalgoo.yaml', async () => {
    expect(await a.saveBasics({ title: 'Lab', theme: 'default', publicView: true })).toEqual({ ok: true })
    expect(current.config!.settings.title).toBe('Lab')
    expect(current.config!.settings.auth.publicView).toBe(true)
    expect((await a.saveBasics({ title: ' ', theme: 'default', publicView: false })).ok).toBe(false)
  })

  it('previews and imports Homepage files, asking before it replaces what is there', async () => {
    const files = {
      'services.yaml': `- Media:\n    - Jellyfin:\n        href: https://jellyfin.example.home\n        widget: { type: jellyfin, url: http://192.168.1.7:8096, key: "{{HOMEPAGE_VAR_JF}}" }\n    - Docs:\n        href: https://docs.example.home\n`,
    }
    const p = await a.previewImport(files)
    expect(p).toMatchObject({ ok: true, groups: 1, tiles: 2, integrations: 1, replaces: true })
    expect((await a.applyImport(files, false)).ok).toBe(false)
    expect(await a.applyImport(files, true)).toMatchObject({ ok: true, message: 'Imported 2 tiles and 1 integration.' })
    expect(current.config!.integrations.map((i) => i.type)).toEqual(['jellyfin'])
    expect(current.config!.dashboard.groups.map((g) => g.name)).toEqual(['Media'])
    expect((await a.previewImport({})).ok).toBe(false)
  })

  it('puts a health row first on the dashboard, or changes the one there', async () => {
    expect(await a.saveHealthRow(['services', 'mounts', 'bogus'])).toEqual({ ok: true })
    const first = current.config!.dashboard.widgets[0] as { type: string; cards: string[] }
    expect(first).toEqual({ type: 'health', cards: ['services', 'mounts'] })
    await a.saveHealthRow(['backups'])
    expect(current.config!.dashboard.widgets.filter((w) => w.type === 'health')).toEqual([{ type: 'health', cards: ['backups'] }])
    expect(await readFile(join(dir, 'dashboard.yaml'), 'utf8')).toMatch(/cards: \[ ?backups ?\]/)
  })

  it('writes the first alert channel and starter rules into a new alerts.yaml', async () => {
    expect(await a.saveAlerts({ type: 'ntfy', url: '', topic: 'portalgoo-abc' }, ['disk-full', 'host-silent'], '23:00-07:00')).toEqual({
      ok: true,
    })
    const alerts = current.config!.alerts!
    expect(alerts.channels).toEqual([{ id: 'main', name: 'Phone (ntfy)', type: 'ntfy', url: 'https://ntfy.sh', topic: 'portalgoo-abc' }])
    expect(alerts.rules.map((r) => r.id)).toEqual(['disk-full', 'host-silent'])
    expect(alerts.quietHours).toBe('23:00-07:00')
    // Again with email: the channel is replaced, rules are kept and not doubled.
    await a.saveAlerts({ type: 'email', host: 'smtp.example.home', port: 587, username: 'u', from: 'h@example.home', to: 'me@example.home, you@example.home' }, ['disk-full', 'backups'], '')
    expect(current.config!.alerts!.channels[0]).toMatchObject({ type: 'email', password: { secret: 'alerts_smtp_password' }, to: ['me@example.home', 'you@example.home'] })
    expect(current.config!.alerts!.rules.map((r) => r.id)).toEqual(['disk-full', 'host-silent', 'backups'])
  })

  it('gives a newly added app a tile in an Apps group, once', async () => {
    const id = current.config!.integrations[0]!.id
    const before = current.config!.dashboard.groups.flatMap((g) => g.tiles).filter((t) => t.integration === id).length
    if (before === 0) {
      expect(await a.addTileFor(id)).toEqual({ ok: true })
      expect(current.config!.dashboard.groups.find((g) => g.name === 'Apps')?.tiles).toEqual([{ integration: id }])
    }
    await a.addTileFor(id)
    expect(current.config!.dashboard.groups.flatMap((g) => g.tiles).filter((t) => t.integration === id)).toHaveLength(1)
    expect((await a.addTileFor('nope')).ok).toBe(false)
  })
})
