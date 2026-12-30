import { loadConfig, type PortalgooConfig } from '@portalgoo/core/config'
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'

let dir = ''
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
    config: { current, reload },
  }),
}))

const example = fileURLToPath(new URL('../../../config.starter', import.meta.url))

describe('Settings > Alerts editing', async () => {
  const a = await import('@/app/settings/alerts/actions')
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'portalgoo-alerts-'))
    await cp(example, dir, { recursive: true })
    await writeFile(join(dir, 'alerts.yaml'), '# my alerts\nchannels: []\nrules: []\n')
    await reload()
  })

  it('adds, changes and removes channels and rules, keeping comments', async () => {
    expect(await a.saveChannel({ id: 'phone', type: 'ntfy', topic: 'lab-x7' })).toMatchObject({ ok: true })
    expect(
      await a.saveRule({ id: 'disk', name: 'Disk nearly full', metric: 'disk', above: 90, for: '10m', notify: ['phone'] }),
    ).toMatchObject({ ok: true })
    expect(current.config!.alerts!.rules).toEqual([
      { id: 'disk', name: 'Disk nearly full', metric: 'disk', above: 90, for: '10m', notify: ['phone'], urgent: false },
    ])
    // Change it in place, under the same id.
    await a.saveRule({ id: 'disk', name: 'Disk full', metric: 'disk', above: 95 }, 'disk')
    expect(current.config!.alerts!.rules.map((r) => r.name)).toEqual(['Disk full'])
    const text = await readFile(join(dir, 'alerts.yaml'), 'utf8')
    expect(text).toContain('# my alerts')

    expect(await a.saveAlertTiming({ quietHours: '23:00-07:00', repeat: '6h' })).toMatchObject({ ok: true })
    expect(current.config!.alerts).toMatchObject({ quietHours: '23:00-07:00', repeat: '6h' })
    await a.saveAlertTiming({ quietHours: '', repeat: '' })
    expect(current.config!.alerts!.quietHours).toBeUndefined()

    expect(await a.deleteRule('disk')).toMatchObject({ ok: true })
    expect(await a.deleteChannel('phone')).toMatchObject({ ok: true })
    expect(current.config!.alerts).toMatchObject({ rules: [], channels: [] })
  })

  it('refuses what the schema or the cross-checks would', async () => {
    await a.saveChannel({ id: 'phone', type: 'ntfy', topic: 'lab-x7' })
    expect((await a.saveRule({ id: 'x', name: 'X', metric: 'cpu' })).ok).toBe(false) // no above or below
    expect(await a.saveRule({ id: 'y', name: 'Y', host: 'silent', notify: ['nope'] })).toEqual({ ok: false, error: 'No channel "nope".' })
    expect((await a.saveChannel({ id: 'phone', type: 'ntfy', topic: 'other' })).ok).toBe(false) // id taken
    await a.saveRule({ id: 'z', name: 'Z', host: 'silent', notify: ['phone'] })
    expect((await a.deleteChannel('phone')).ok).toBe(false) // a rule sends to it
    expect((await a.saveAlertTiming({ quietHours: 'late', repeat: '' })).ok).toBe(false)
  })
})
