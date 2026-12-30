import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { readAsset, SVG_CSP } from '../src/lib/server/assets'
import { plainIssue } from '../src/lib/schema-form'
import { throughputOf } from '../src/lib/tiles'
import { writeThen } from '../src/lib/write-then'

describe('readAsset', () => {
  const dir = mkdtempSync(join(tmpdir(), 'portalgoo-assets-'))
  mkdirSync(join(dir, 'assets', 'icons'), { recursive: true })
  writeFileSync(join(dir, 'assets', 'icons', 'nas.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
  writeFileSync(join(dir, 'assets', 'logo.png'), 'png')
  writeFileSync(join(dir, 'assets', 'notes.html'), '<script>')
  writeFileSync(join(dir, 'secret.txt'), 'x')
  it('serves images with nosniff, and SVG with a no-script policy', async () => {
    const svg = await readAsset(dir, ['icons', 'nas.svg'])
    expect(svg.ok && svg.headers['Content-Type']).toBe('image/svg+xml')
    expect(svg.ok && svg.headers['Content-Security-Policy']).toBe(SVG_CSP)
    expect(svg.ok && svg.headers['X-Content-Type-Options']).toBe('nosniff')
    const png = await readAsset(dir, ['logo.png'])
    expect(png.ok && png.headers['Content-Security-Policy']).toBeUndefined()
  })
  it('refuses other types, traversal and hidden files', async () => {
    expect(await readAsset(dir, ['notes.html'])).toMatchObject({ ok: false, status: 404 })
    expect(await readAsset(dir, ['..', 'secret.txt'])).toMatchObject({ ok: false, status: 400 })
    expect(await readAsset(dir, ['.hidden.png'])).toMatchObject({ ok: false, status: 400 })
    expect(await readAsset(dir, ['icons/../../secret.txt'])).toMatchObject({ ok: false, status: 400 })
    expect(await readAsset(dir, ['missing.png'])).toMatchObject({ ok: false, status: 404 })
  })
})

describe('plainIssue', () => {
  const schema = z.object({
    url: z.string().url(),
    port: z.number().int().min(1).max(65535),
    mode: z.enum(['a', 'b']),
    name: z.string().min(1, 'Give it a name'),
  })
  it('replaces Zod defaults and keeps messages an integration wrote', () => {
    const r = schema.safeParse({ url: 'nope', port: 0, mode: 'c', name: '' }, { error: plainIssue })
    const byKey = Object.fromEntries(r.error!.issues.map((i) => [String(i.path[0]), i.message]))
    expect(byKey).toEqual({
      url: 'Enter a full address, like http://192.168.1.10:8989.',
      port: 'Use 1 or more.',
      mode: 'Choose one of a, b.',
      name: 'Give it a name',
    })
    const missing = schema.safeParse({}, { error: plainIssue })
    expect(missing.error!.issues[0]!.message).toBe('This is required.')
  })
})

describe('writeThen', () => {
  it('reports success once the write happened, even if the follow-up fails', async () => {
    const errors: unknown[] = []
    const r = await writeThen(async () => 'hash', async () => { throw new Error('db down') }, (e) => errors.push(e))
    expect(r).toEqual({ ok: true, value: 'hash', afterFailed: true })
    expect(errors).toHaveLength(1)
  })
  it('reports failure when the write fails, without running the follow-up', async () => {
    let ran = false
    const r = await writeThen(async () => { throw new Error('changed') }, async () => { ran = true }, () => {})
    expect(r.ok).toBe(false)
    expect(ran).toBe(false)
  })
})

describe('throughputOf', () => {
  it('reads the panel only when the integration turned it on', () => {
    const base = { id: '0.0', status: 'up' as const, fields: [], fetchedAt: 0 }
    expect(throughputOf({ ...base, data: { throughputPanel: false, throughput: { wanDown: 1 } } })).toBeNull()
    expect(throughputOf({ ...base, data: { throughputPanel: true, throughput: { wanDown: 96e6, wanUp: 'x' } } })).toEqual({
      wanDown: 96e6, wanUp: null, lanDown: null, lanUp: null, latency: null,
    })
  })
})

describe('readAssetIn (plugin assets)', () => {
  it('serves from any folder with the same rules', async () => {
    const { readAssetIn } = await import('../src/lib/server/assets')
    const dir = mkdtempSync(join(tmpdir(), 'portalgoo-plugin-'))
    writeFileSync(join(dir, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
    const r = await readAssetIn(dir, ['icon.svg'])
    expect(r.ok && r.headers['Content-Security-Policy']).toBe(SVG_CSP)
    expect(await readAssetIn(dir, ['..', 'etc'])).toMatchObject({ ok: false, status: 400 })
  })
})
