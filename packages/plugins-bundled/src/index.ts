/**
 * The plugins compiled into this build (SPEC.md "Plugins": v1 is bundled), in one list the web process and the
 * worker both import, so both see the same plugin integrations (tiles and history alike). Its own package because
 * a plugin may depend on @portalgoo/integrations, so the list can't live there. `plugins:` in portalgoo.yaml turns them on.
 * The list itself is generated from the folders in plugins/ by scripts/plugins.mts.
 *
 * Roots (where a plugin's assets, themes and fonts are read from) are the repo's `plugins/<id>` folders:
 * PORTALGOO_PLUGINS_ROOT if set, else the first of the working directory and its two parents that has them.
 */
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { BundledPlugin } from '@portalgoo/core/plugin'
import { pluginLoader } from '@portalgoo/integrations/plugins'
import { plugins } from './plugins.generated'

function repoRoot(cwd = process.cwd()): string {
  if (process.env.PORTALGOO_PLUGINS_ROOT) return process.env.PORTALGOO_PLUGINS_ROOT
  for (const dir of [cwd, join(/*turbopackIgnore: true*/ cwd, '..'), join(/*turbopackIgnore: true*/ cwd, '../..')])
    if (existsSync(/*turbopackIgnore: true*/ join(dir, 'plugins'))) return dir
  return cwd
}

const repo = repoRoot()

export const bundledPlugins: readonly BundledPlugin[] = plugins.map(({ dir, manifest }) => ({
  manifest,
  root: resolve(/*turbopackIgnore: true*/ repo, dir),
}))

/** A loader over the bundled plugins: call it with portalgoo.yaml's `plugins:` list. */
export const bundledPluginLoader = (env = process.env.NODE_ENV) => pluginLoader(bundledPlugins, env)
