import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { bundledPluginLoader, bundledPlugins } from '../src'

describe('bundled plugins', () => {
  it('are found in plugins/, and contribute only when they are on', () => {
    const example = bundledPlugins.find((b) => b.manifest.id === 'example-pack')
    expect(existsSync(join(example!.root, 'themes/harbour.css'))).toBe(true)
    const load = bundledPluginLoader('production')
    expect(load([]).widgets.has('example-pack/banner')).toBe(false)
    const on = load(['example-pack'])
    expect(on.problems).toEqual([])
    expect(on.widgets.has('example-pack/banner')).toBe(true)
  })

  it('have folder names that match their ids', () => {
    for (const b of bundledPlugins) expect(b.root.endsWith(`plugins/${b.manifest.id}`)).toBe(true)
  })
})
