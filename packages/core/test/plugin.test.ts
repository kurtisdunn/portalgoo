import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  definePlugin,
  loadPlugins,
  pluginAssetPrefix,
  pluginTablePrefix,
  resolvePluginPath,
  widgetType,
  type WidgetProps,
} from '../src/plugin'
import { defineIntegration } from '../src/integration'
import { fakeIntegration } from '../src/testing'

const Hero = (props: WidgetProps<{ scene?: string }>) => `banner ${props.options.scene ?? 'night'}`
const House = () => 'house'

const pack = definePlugin({
  id: 'demo-pack',
  name: 'Demo pack',
  version: '0.1.0',
  integrations: [defineIntegration({ ...fakeIntegration, type: 'demo-source', name: 'Demo source' })],
  widgets: {
    banner: { component: Hero, options: z.object({ scene: z.enum(['night', 'day']).optional() }), label: 'Scene' },
    'health-house': House,
  },
  collectors: [{ id: 'raid', every: '5m', run: async () => {} }],
  themes: [{ id: 'demo', css: './theme.css' }],
  assets: './assets',
  fonts: [{ family: 'Chewy', src: './fonts/chewy-latin-400.woff2' }],
  migrations: [{ name: '0001_files', up: async () => {} }],
})

describe('definePlugin', () => {
  it('checks the manifest', () => {
    expect(() => definePlugin({ id: 'Bad', name: 'x', version: '0.1.0' })).toThrow(/id must be/)
    expect(() => definePlugin({ id: 'ok', name: 'x', version: 'one' })).toThrow(/semver/)
    expect(() => definePlugin({ id: 'ok', name: 'x', version: '0.1.0', widgets: { 'Big Hero': House } })).toThrow(
      /slug/,
    )
    expect(() =>
      definePlugin({
        id: 'ok',
        name: 'x',
        version: '0.1.0',
        collectors: [{ id: 'c', every: 'often', run: async () => {} }],
      }),
    ).toThrow(/isn't a duration/)
    expect(() => definePlugin({ id: 'ok', name: 'x', version: '0.1.0', assets: '../../etc' })).toThrow(
      /inside the plugin/,
    )
    expect(() => definePlugin({ id: 'ok', name: 'x', version: '0.1.0', assets: '/etc' })).toThrow(/inside the plugin/)
  })
  it('names things by plugin', () => {
    expect(widgetType('example-pack', 'banner')).toBe('example-pack/banner')
    expect(pluginTablePrefix('example-pack')).toBe('plugin_example_pack_')
    expect(pluginAssetPrefix('example-pack')).toBe('/plugins/example-pack/')
  })
  it('resolves paths inside the plugin root only', () => {
    expect(resolvePluginPath('/app/plugins/demo/', './assets/../theme.css')).toBe('/app/plugins/demo/theme.css')
    expect(() => resolvePluginPath('/app/plugins/demo', 'a/../../x')).toThrow(/outside/)
  })
})

describe('loadPlugins', () => {
  const bundled = [{ manifest: pack, root: '/app/plugins/demo' }]

  it('contributes nothing when off', () => {
    const r = loadPlugins(bundled, [], [fakeIntegration])
    expect(r.plugins).toEqual([])
    expect(r.widgets.size).toBe(0)
    expect(r.integrations.list().map((d) => d.type)).toEqual(['fake'])
    expect(r.problems).toEqual([])
  })
  it('collects everything from enabled plugins, namespaced', () => {
    const r = loadPlugins(bundled, ['demo-pack'], [fakeIntegration])
    expect(r.integrations.has('demo-source')).toBe(true)
    expect([...r.widgets.keys()]).toEqual(['demo-pack/banner', 'demo-pack/health-house'])
    expect(r.widgets.get('demo-pack/health-house')?.component).toBe(House)
    expect(r.collectors[0]).toMatchObject({ id: 'raid', plugin: 'demo-pack' })
    expect(typeof r.collectors[0]!.run).toBe('function')
    expect(r.themes[0]).toMatchObject({ id: 'demo', path: '/app/plugins/demo/theme.css' })
    expect(r.fonts[0]!.path).toBe('/app/plugins/demo/fonts/chewy-latin-400.woff2')
    expect(r.migrations[0]!.key).toBe('demo-pack/0001_files')
  })
  it('reports unknown plugins and clashing integration types without throwing', () => {
    const clash = definePlugin({ id: 'clash', name: 'Clash', version: '1.0.0', integrations: [fakeIntegration] })
    const r = loadPlugins([...bundled, { manifest: clash, root: '/x' }], ['nope', 'clash'], [fakeIntegration])
    expect(r.problems).toEqual([
      'portalgoo.yaml: plugin "nope" isn\'t in this build. Available: demo-pack, clash',
      'Plugin "clash": integration type "fake" already exists; skipped',
    ])
    expect(r.plugins.map((p) => p.manifest.id)).toEqual(['clash'])
  })
})
