import { loadPlugins } from '@portalgoo/core/plugin'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import pack from './index'

const root = fileURLToPath(new URL('..', import.meta.url))

describe('example-pack', () => {
  it('adds its widget and theme only when turned on', () => {
    expect(loadPlugins([{ manifest: pack, root }], []).widgets.size).toBe(0)
    const on = loadPlugins([{ manifest: pack, root }], ['example-pack'])
    expect(on.problems).toEqual([])
    expect(on.widgets.has('example-pack/banner')).toBe(true)
  })

  it('checks the banner options', () => {
    const { options } = pack.widgets.banner
    expect(options.safeParse({ text: 'Bins go out tonight' }).success).toBe(true)
    expect(options.safeParse({ text: 'x', link: 'wiki' }).success).toBe(false)
  })

  it('ships the files the manifest names', () => {
    for (const f of [pack.themes[0].css, 'assets/buoy.svg']) expect(existsSync(join(root, f))).toBe(true)
  })
})
