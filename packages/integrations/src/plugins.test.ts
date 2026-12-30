import { defineIntegration } from '@portalgoo/core/integration'
import { definePlugin } from '@portalgoo/core/plugin'
import { fakeIntegration } from '@portalgoo/core/testing'
import { describe, expect, it } from 'vitest'
import { pluginLoader } from './plugins'

const demo = definePlugin({
  id: 'demo',
  name: 'Demo',
  version: '0.1.0',
  integrations: [defineIntegration({ ...fakeIntegration, type: 'demo-source', name: 'Demo source' })],
})

describe('pluginLoader (shared by web and worker)', () => {
  it('serves built-ins, the fake outside production, and enabled plugins', () => {
    const load = pluginLoader([{ manifest: demo, root: '/x' }], 'development')
    expect(load([]).integrations.has('sonarr')).toBe(true)
    expect(load([]).integrations.has('fake')).toBe(true)
    expect(load([]).integrations.has('demo-source')).toBe(false)
    expect(load(['demo']).integrations.has('demo-source')).toBe(true)
    expect(load(['nope']).problems[0]).toMatch(/plugin "nope" isn't in this build/)
    expect(pluginLoader([], 'production')([]).integrations.has('fake')).toBe(false)
  })
  it('reuses the loaded set while the list is the same', () => {
    const load = pluginLoader([{ manifest: demo, root: '/x' }], 'development')
    expect(load(['demo'])).toBe(load(['demo']))
  })
})
