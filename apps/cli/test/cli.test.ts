import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const CLI = join(__dirname, '../src/index.ts')
const run = (args: string[], env: Record<string, string> = {}, input?: string) =>
  spawnSync('pnpm', ['exec', 'tsx', CLI, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
    cwd: join(__dirname, '..'),
    input,
  })

let dir: string
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'portalgoo-cli-'))
})
afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('portalgoo cli', () => {
  it('generates a 32-byte key', () => {
    const out = execFileSync('pnpm', ['exec', 'tsx', CLI, 'generate-key'], {
      encoding: 'utf8',
      cwd: join(__dirname, '..'),
    }).trim()
    expect(Buffer.from(out, 'base64')).toHaveLength(32)
  })

  it('checks the example config and reports a broken one', async () => {
    expect(run(['check-config', join(__dirname, '../../../config.example')]).stdout).toContain(
      'OK. 3 hosts, 3 integrations, 2 groups',
    )
    await writeFile(join(dir, 'portalgoo.yaml'), 'maxColumns: 99\n')
    const bad = run(['check-config', dir])
    expect(bad.status).toBe(1)
    expect(bad.stderr).toContain('portalgoo.yaml line 1')
  })

  it('writes schema files', async () => {
    const out = join(dir, 'schema')
    run(['schema', out])
    expect((await readdir(out)).sort()).toEqual(['alerts.json', 'dashboard.json', 'hosts.json', 'integrations.json', 'portalgoo.json'])
  })

  it('migrates and rotates the key on a fresh SQLite file', async () => {
    const key = run(['generate-key']).stdout.trim()
    const next = run(['generate-key']).stdout.trim()
    const env = { DATABASE_URL: `file:${join(dir, 'h.db')}`, PORTALGOO_SECRET_KEY: key }
    expect(run(['migrate'], env).stdout).toContain('Applied: 0001_foundations')
    expect(run(['migrate'], env).stdout).toContain('up to date')
    const r = run(['rotate-key', '--old', key, '--new', next], env)
    expect(r.stdout).toContain('Re-encrypted 0 secrets')
  }, 60_000)

  it('explains a missing key', () => {
    const r = run(['migrate'], { DATABASE_URL: `file:${join(dir, 'k.db')}`, PORTALGOO_SECRET_KEY: '' })
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('generate-key')
  })

  it('creates the first admin from stdin, once', async () => {
    const env = {
      DATABASE_URL: `file:${join(dir, 'admin.db')}`,
      PORTALGOO_SECRET_KEY: Buffer.alloc(32, 7).toString('base64'),
    }
    const first = run(['create-admin', 'Owner@Example.home', 'Owner'], env, 'a long enough password\n')
    expect(first.stdout).toContain('Created the admin owner@example.home')
    expect(first.status).toBe(0)
    const again = run(['create-admin', 'other@example.home'], env, 'another long password\n')
    expect(again.status).toBe(1)
    expect(again.stderr).toContain('already has an admin')
    const short = run(['create-admin', 'x@example.home'], { ...env, DATABASE_URL: `file:${join(dir, 'b.db')}` }, 'short\n')
    expect(short.stderr).toContain('at least 10')
    expect(run(['create-admin'], env).status).toBe(2)
  }, 60_000)
})
