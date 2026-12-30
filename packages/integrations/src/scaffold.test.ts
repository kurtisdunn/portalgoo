import { createTestCtx } from '@portalgoo/core/testing'
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { builtinIntegrations } from './index'
import { checkName, checkType, scaffoldIntegration } from './scaffold'
import { routes } from './testing'

/**
 * Scaffolds into a temp folder, never the real package (other tests list its folders). `src` and `node_modules` link
 * back to the package, so the generated files' `../src/...` imports and packages resolve as they would in place.
 */
const pkg = fileURLToPath(new URL('..', import.meta.url))
const root = mkdtempSync(join(tmpdir(), 'portalgoo scaffold '))
symlinkSync(join(pkg, 'src'), join(root, 'src'))
symlinkSync(join(pkg, 'node_modules'), join(root, 'node_modules'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const load = async (type: string) => (await import(/* @vite-ignore */ join(root, type, 'index.ts'))).default

describe('new-integration scaffolder', () => {
  it('writes the definition, a fixture, a test and an icon, and the definition works', async () => {
    const r = await scaffoldIntegration('scaffold-test', root, 'Scaffold Test')
    expect(r.files.map((f) => f.slice(root.length + 1))).toEqual([
      'scaffold-test/index.ts',
      'scaffold-test/fixtures/status.json',
      'scaffold-test/index.test.ts',
      'scaffold-test/icon.svg',
    ])
    const def = await load('scaffold-test')
    expect(def.type).toBe('scaffold-test')
    expect(def.icon).toBe('/icons/integrations/scaffold-test.svg')
    const fixture = JSON.parse(readFileSync(join(root, 'scaffold-test/fixtures/status.json'), 'utf8'))
    const s = await def.fetchStats(
      createTestCtx(def, { options: { url: 'http://x.example.home' }, fetch: routes({ '/api/status': fixture }) }),
    )
    expect(s).toEqual({ status: 'up', fields: { items: 42, failed: 0 } })
    expect(r.next[0]).toMatch(/builtinIntegrations/)
    // Nothing went into the real package.
    expect(() => readFileSync(join(pkg, 'scaffold-test/index.ts'))).toThrow()
  })

  it('escapes a display name with quotes, backticks, a comment end and markup', async () => {
    const name = 'Bob\'s "App" `x` */ <b>&${1}'
    await scaffoldIntegration('odd-name', root, name)
    const def = await load('odd-name')
    expect(def.name).toBe(name)
    expect(def.options.shape.url.description).toBe(`Address of ${name}, like http://server.example.home:8080`)
    const test = readFileSync(join(root, 'odd-name/index.test.ts'), 'utf8')
    const re = new RegExp(JSON.parse(/new RegExp\((".*")\)/.exec(test)![1]!))
    expect(re.test(`${name} refused the API key`)).toBe(true)
    const svg = readFileSync(join(root, 'odd-name/icon.svg'), 'utf8')
    const title = /<title>(.*)<\/title>/.exec(svg)![1]!
    expect(title).toBe("Bob's &quot;App&quot; `x` */ &lt;b&gt;&amp;${1}")
    // The name variable can't clash with the file's imports, whatever the type.
    await scaffoldIntegration('status', root)
    expect((await load('status')).type).toBe('status')
  })

  it('refuses bad types, reserved and taken names, and bad display names, before writing anything', async () => {
    for (const bad of ['Bad_Type', 'a', '-app', 'app-', 'my--app', '9lives', 'x'.repeat(41), '../escape', 'a b'])
      expect(() => checkType(bad), bad).toThrow(/isn't a usable type/)
    expect(() => checkType('src')).toThrow(/reserved/)
    expect(() => checkType('health')).toThrow(/reserved/)
    expect(() =>
      checkType(
        'sonarr',
        builtinIntegrations.map((d) => d.type),
      ),
    ).toThrow(/already exists/)
    expect(() => checkName('two\nlines')).toThrow(/one line/)
    expect(() => checkName('x'.repeat(61))).toThrow(/one line of 1 to 60/)
    await expect(scaffoldIntegration('../escape', root)).rejects.toThrow(/isn't a usable type/)
    await expect(scaffoldIntegration('fine-type', root, '')).rejects.toThrow(/display name/)
    expect(() => readFileSync(join(root, 'fine-type/index.ts'))).toThrow()
    await scaffoldIntegration('again', root)
    await expect(scaffoldIntegration('again', root)).rejects.toThrow(/already exists/)
  })
})
