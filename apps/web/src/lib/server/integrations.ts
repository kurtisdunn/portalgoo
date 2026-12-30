import 'server-only'
import type { IntegrationRegistry } from '@portalgoo/core/integration'
import { bundledPluginLoader } from '@portalgoo/plugins-bundled'
import { runtimeIfReady } from './runtime'

/**
 * The web process's integration registry, used by the tile route and the settings pages: every built-in, the fake
 * integration outside production, and the integrations of the plugins turned on in portalgoo.yaml. The same loader as
 * the worker's (`@portalgoo/integrations/plugins`), so both processes see the same types.
 *
 * The returned object is stable and delegates to the registry for the current `plugins:` list, so holders (the tile
 * service) follow config changes. Unknown plugin names and clashes are reported by `pluginProblems()`.
 */
const g = globalThis as unknown as {
  __portalgooPlugins?: ReturnType<typeof bundledPluginLoader>
  __portalgooRegistry?: IntegrationRegistry
}

export function loadedPlugins() {
  g.__portalgooPlugins ??= bundledPluginLoader()
  return g.__portalgooPlugins(runtimeIfReady()?.config.current.config?.settings.plugins ?? [])
}

/** Plain-words problems from loading plugins (an unknown name in `plugins:`, a clashing integration type). */
export const pluginProblems = (): string[] => loadedPlugins().problems

export function integrationRegistry(): IntegrationRegistry {
  g.__portalgooRegistry ??= {
    register: (def) => loadedPlugins().integrations.register(def),
    get: (type) => loadedPlugins().integrations.get(type),
    require: (type) => loadedPlugins().integrations.require(type),
    has: (type) => loadedPlugins().integrations.has(type),
    list: () => loadedPlugins().integrations.list(),
    parseInstance: (instance) => loadedPlugins().integrations.parseInstance(instance),
    optionsJsonSchema: (type) => loadedPlugins().integrations.optionsJsonSchema(type),
  }
  return g.__portalgooRegistry
}
