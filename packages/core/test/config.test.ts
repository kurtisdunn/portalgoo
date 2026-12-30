import { chmod, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ConfigStore,
  ConfigWriteError,
  jsonSchemaFor,
  loadConfig,
  parseDuration,
  sha256,
  updateConfigFile,
} from '../src/config'

const EXAMPLE = join(__dirname, '../../../config.example')
let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'portalgoo-config-'))
})
afterEach(async () => {
  await chmod(dir, 0o755).catch(() => {})
  await rm(dir, { recursive: true, force: true })
})

describe('loadConfig', () => {
  it('loads the example config', async () => {
    const r = await loadConfig(EXAMPLE, {})
    if (!r.ok) throw new Error(JSON.stringify(r.problems))
    expect(r.config.settings.title).toBe('Portalgoo')
    expect(r.config.settings.history.raw).toBe('2d')
    expect(r.config.hosts.map((h) => h.id)).toEqual(['server', 'nas', 'router'])
    expect(r.config.dashboard.groups[0]!.tiles).toHaveLength(2)
  })

  it('gives defaults for an empty folder', async () => {
    const r = await loadConfig(dir, {})
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.config.settings.theme).toBe('default')
      expect(r.config.settings.auth.publicView).toBe(false)
      expect(r.config.settings.polling.tiles).toBe('15s')
      expect(r.config.hosts).toEqual([])
    }
  })

  it('reports the line of a bad value', async () => {
    await writeFile(join(dir, 'dashboard.yaml'), 'groups:\n  - name: A\n    tiles:\n      - name: x\n        span: 9\n')
    const r = await loadConfig(dir, {})
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.problems[0]).toMatchObject({ file: 'dashboard.yaml', line: 5, path: 'groups.0.tiles.0.span' })
  })

  it('reports YAML syntax errors with a line', async () => {
    await writeFile(join(dir, 'portalgoo.yaml'), 'title: ok\nhistory: [unclosed\n')
    const r = await loadConfig(dir, {})
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.problems[0]!.line).toBeGreaterThan(0)
  })

  it('substitutes environment variables and reports missing ones', async () => {
    await writeFile(join(dir, 'portalgoo.yaml'), 'title: ${SITE_TITLE}\n')
    const ok = await loadConfig(dir, { SITE_TITLE: 'Home' })
    expect(ok.ok && ok.config.settings.title).toBe('Home')
    const missing = await loadConfig(dir, {})
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.problems[0]!.message).toContain('SITE_TITLE')
  })

  it('accepts JSON and refuses two files for one name', async () => {
    await writeFile(join(dir, 'portalgoo.json'), '{"title":"From JSON"}')
    const r = await loadConfig(dir, {})
    expect(r.ok && r.config.settings.title).toBe('From JSON')
    await writeFile(join(dir, 'portalgoo.yaml'), 'title: From YAML\n')
    const both = await loadConfig(dir, {})
    expect(both.ok).toBe(false)
  })

  it('checks references across files', async () => {
    await writeFile(
      join(dir, 'hosts.yaml'),
      'hosts:\n  - { id: a, name: A }\n  - { id: a, name: B }\n  - { id: c, name: C, agent: false }\n',
    )
    await writeFile(join(dir, 'integrations.yaml'), 'integrations:\n  - { id: s, type: sonarr, host: nope }\n')
    await writeFile(join(dir, 'dashboard.yaml'), 'groups:\n  - name: G\n    tiles:\n      - integration: missing\n')
    const r = await loadConfig(dir, {})
    expect(r.ok).toBe(false)
    if (!r.ok) {
      const text = r.problems.map((p) => p.message).join('\n')
      expect(text).toContain('Two hosts have the id "a"')
      expect(text).toContain('No host has the id "nope"')
      expect(text).toContain('No integration has the id "missing"')
      expect(text).toContain('C has no agent and no ping address')
    }
  })

  it('refuses unknown keys, in plain words', async () => {
    await writeFile(join(dir, 'portalgoo.yaml'), 'titel: typo\nmaxColumns: nine\n')
    const r = await loadConfig(dir, {})
    expect(r.ok).toBe(false)
    if (!r.ok) {
      const text = r.problems.map((p) => p.message)
      expect(text).toContain('Unknown setting "titel". Check the spelling.')
      expect(text).toContain('Expected a number.')
    }
  })
})

describe('parseDuration', () => {
  it('parses units', () => {
    expect(parseDuration('15s')).toBe(15)
    expect(parseDuration('2d')).toBe(172800)
    expect(() => parseDuration('2 days')).toThrow()
  })
})

describe('ConfigStore', () => {
  it('keeps the last good config when a file breaks, and recovers', async () => {
    await writeFile(join(dir, 'portalgoo.yaml'), 'title: One\n')
    const warnings: string[] = []
    const store = new ConfigStore(dir, {}, { info: () => {}, warn: (m) => warnings.push(m) })
    await store.reload()
    expect(store.current.config?.settings.title).toBe('One')
    await writeFile(join(dir, 'portalgoo.yaml'), 'title: [broken\n')
    await store.reload()
    await store.reload() // same problem twice: logged once
    expect(store.current.config?.settings.title).toBe('One')
    expect(store.current.problems.length).toBeGreaterThan(0)
    expect(warnings).toHaveLength(1)
    await writeFile(join(dir, 'portalgoo.yaml'), 'title: Two\n')
    await store.reload()
    expect(store.current.config?.settings.title).toBe('Two')
    expect(store.current.problems).toEqual([])
  })

  it('reloads when a file changes', async () => {
    await writeFile(join(dir, 'portalgoo.yaml'), 'title: Before\n')
    const store = new ConfigStore(dir, {}, { info: () => {}, warn: () => {} })
    await store.reload()
    store.watch()
    await new Promise((r) => setTimeout(r, 200))
    const changed = new Promise<string | undefined>((resolve) =>
      store.onChange((s) => resolve(s.config?.settings.title)),
    )
    await writeFile(join(dir, 'portalgoo.yaml'), 'title: After\n')
    await expect(changed).resolves.toBe('After')
    await store.close()
  }, 10_000)
})

describe('updateConfigFile', () => {
  it('keeps comments and order', async () => {
    const text = '# My dashboard\ntitle: Old # inline\nmaxColumns: 3\n'
    await writeFile(join(dir, 'portalgoo.yaml'), text)
    const { hash } = await updateConfigFile(dir, 'portalgoo', (d) => d.set('title', 'New'), { expectedHash: sha256(text) })
    const out = await readFile(join(dir, 'portalgoo.yaml'), 'utf8')
    expect(out).toBe('# My dashboard\ntitle: New # inline\nmaxColumns: 3\n')
    expect(hash).toBe(sha256(out))
  })

  it('keeps untouched flow lists as [a, b]', async () => {
    const text = 'title: Old\nplugins: [example-pack, other]\n'
    await writeFile(join(dir, 'portalgoo.yaml'), text)
    await updateConfigFile(dir, 'portalgoo', (d) => d.set('title', 'New'), { expectedHash: sha256(text) })
    expect(await readFile(join(dir, 'portalgoo.yaml'), 'utf8')).toBe('title: New\nplugins: [example-pack, other]\n')
  })

  it('creates a missing file', async () => {
    await updateConfigFile(dir, 'hosts', (d) => d.set('hosts', [{ id: 'a', name: 'A' }]), { expectedHash: null })
    const r = await loadConfig(dir, {})
    expect(r.ok && r.config.hosts[0]!.id).toBe('a')
  })

  it('refuses when the file changed since it was loaded', async () => {
    await writeFile(join(dir, 'portalgoo.yaml'), 'title: A\n')
    await expect(
      updateConfigFile(dir, 'portalgoo', (d) => d.set('title', 'B'), { expectedHash: sha256('title: Z\n') }),
    ).rejects.toMatchObject({ code: 'changed' })
  })

  it('refuses an invalid change and leaves the file alone', async () => {
    await writeFile(join(dir, 'portalgoo.yaml'), 'title: A\n')
    await expect(
      updateConfigFile(dir, 'portalgoo', (d) => d.set('maxColumns', 99), { expectedHash: undefined }),
    ).rejects.toBeInstanceOf(ConfigWriteError)
    expect(await readFile(join(dir, 'portalgoo.yaml'), 'utf8')).toBe('title: A\n')
  })

  // Root ignores folder permissions, so this can only be checked as an ordinary user (CI jobs run as root).
  it.skipIf(process.getuid?.() === 0)('refuses on a read-only folder', async () => {
    await cp(join(EXAMPLE, 'portalgoo.yaml'), join(dir, 'portalgoo.yaml'))
    await chmod(dir, 0o555)
    await expect(
      updateConfigFile(dir, 'portalgoo', (d) => d.set('title', 'B'), { expectedHash: undefined }),
    ).rejects.toMatchObject({ code: 'read-only' })
  })

  it('writes JSON files as JSON', async () => {
    await writeFile(join(dir, 'portalgoo.json'), '{"title":"A"}')
    await updateConfigFile(dir, 'portalgoo', (d) => d.set('title', 'B'), { expectedHash: undefined })
    expect(JSON.parse(await readFile(join(dir, 'portalgoo.json'), 'utf8'))).toEqual({ title: 'B' })
  })
})

describe('jsonSchemaFor', () => {
  it('describes each file', () => {
    const s = jsonSchemaFor('dashboard') as { properties: Record<string, unknown> }
    expect(Object.keys(s.properties)).toEqual(['widgets', 'groups', 'footer'])
    expect(JSON.stringify(jsonSchemaFor('portalgoo'))).toContain('publicView')
  })
})

describe('secret references', () => {
  it('refuses "key", which would name the master key', async () => {
    const { secretRef } = await import('../src/config/schema')
    expect(secretRef.safeParse({ secret: 'key' }).success).toBe(false)
    expect(secretRef.safeParse({ secret: 'sonarr_api_key' }).success).toBe(true)
  })
})

