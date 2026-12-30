import { loadPlugins, type BundledPlugin, type LoadedPlugins } from '@portalgoo/core/plugin'
import type { AnyIntegration } from '@portalgoo/core/integration'
import { fakeIntegration } from '@portalgoo/core/testing'
import { builtinIntegrations } from './index'

/** No plugins: the real list is `@portalgoo/plugins-bundled` (a plugin may depend on this package, so it can't live here). */
export const BUNDLED_PLUGINS: BundledPlugin[] = []

/**
 * The registry, widgets and collectors for the enabled plugins (web and worker alike): built-in integrations (plus the fake one outside production, as in the web
 * process) and whatever the enabled plugins add. Rebuilt only when `plugins:` changes.
 */
export function pluginLoader(bundled: readonly BundledPlugin[] = BUNDLED_PLUGINS, env = process.env.NODE_ENV) {
  let key: string | undefined
  let loaded: LoadedPlugins | undefined
  const builtins: AnyIntegration[] = [...builtinIntegrations, ...(env !== 'production' ? [fakeIntegration] : [])]
  return (enabled: readonly string[]): LoadedPlugins => {
    const k = enabled.join('\0')
    if (!loaded || k !== key) {
      loaded = loadPlugins(bundled, enabled, builtins)
      key = k
    }
    return loaded
  }
}

export type PluginLoader = ReturnType<typeof pluginLoader>
