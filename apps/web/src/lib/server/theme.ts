import 'server-only'
import { createHash } from 'node:crypto'
import { readTheme, type Theme } from '@portalgoo/core/theme'
import { pluginAssetPrefix, resolvePluginPath } from '@portalgoo/core/plugin'
import { googleCatalog, googleFontsUrl, listFonts, themeFontFamilies } from '@portalgoo/core/fonts'
import { relative, sep } from 'node:path'
import { fontFaceCss, fontsDir } from './fonts'
import { loadedPlugins } from './integrations'
import { runtime } from './runtime'

/** @font-face for the fonts of the plugins that are on, served from their assets (`/plugins/<id>/fonts/...`). */
export function pluginFontCss(): string {
  const { plugins, fonts } = loadedPlugins()
  const out: string[] = []
  for (const f of fonts) {
    const p = plugins.find((x) => x.manifest.id === f.plugin)
    if (!p?.manifest.assets) continue
    const rel = relative(resolvePluginPath(p.root, p.manifest.assets), f.path)
    if (rel.startsWith('..') || rel.includes(`..${sep}`)) continue // only fonts inside the assets folder are served
    const family = f.family.replace(/["\\\n]/g, '')
    const url = pluginAssetPrefix(f.plugin) + rel.split(sep).map(encodeURIComponent).join('/')
    out.push(
      `@font-face{font-family:"${family}";src:url("${url}") format("woff2");font-weight:${f.weight ?? 400};font-style:${f.style ?? 'normal'};font-display:swap}`,
    )
  }
  return out.join('')
}

/** Portalgoo's extra tokens, derived from the theme's own colours when it doesn't set them (SPEC.md, Themes). */
export const EXTENSION_DEFAULTS = {
  light: {
    'status-up': 'oklch(0.6 0.17 145)',
    'status-warn': 'oklch(0.72 0.15 80)',
    'status-down': 'var(--destructive)',
    'status-asleep': 'var(--muted-foreground)',
    'font-display': 'var(--font-sans)',
  },
  dark: {
    'status-up': 'oklch(0.72 0.18 145)',
    'status-warn': 'oklch(0.84 0.15 88)',
    'status-down': 'var(--destructive)',
    'status-asleep': 'var(--muted-foreground)',
  },
} as const

/**
 * CSS for the active theme, rebuilt from parsed variables only. Selectors carry extra specificity so they beat the
 * built-in fallback in globals.css whatever order the browser sees them in.
 */
export function themeCss(theme: Theme): string {
  const decl = (vars: Record<string, string>) =>
    Object.entries(vars)
      .map(([k, v]) => `--${k}:${v};`)
      .join('')
  const light = { ...EXTENSION_DEFAULTS.light, ...theme.light }
  const dark = { ...EXTENSION_DEFAULTS.dark, ...theme.dark }
  return `:root:root{${decl(light)}}:root.dark{${decl(dark)}}`
}

export async function activeTheme(): Promise<Theme | null> {
  const rt = await runtime()
  const id = rt.config.current.config?.settings.theme ?? 'default'
  return (await readTheme(rt.themeDirs, id)) ?? (await readTheme(rt.themeDirs, 'default'))
}

/**
 * The Google Fonts stylesheet for the theme's fonts that aren't uploaded or brought by a plugin, or null. Families
 * Google doesn't have are left to fall back to the system font.
 */
export async function googleFontsFor(theme: Theme | null): Promise<string | null> {
  if (!theme) return null
  const local = new Set([
    ...(await listFonts(await fontsDir())).map((f) => f.family.toLowerCase()),
    ...loadedPlugins().fonts.map((f) => f.family.toLowerCase()),
  ])
  const missing = themeFontFamilies({ ...theme.light, ...theme.dark }).filter((f) => !local.has(f.toLowerCase()))
  if (!missing.length) return null
  const catalog = await googleCatalog()
  return catalog ? googleFontsUrl(missing, catalog) : null
}

/**
 * Everything /theme.css serves: an @import of Google Fonts for the theme's fonts that aren't installed (it has to
 * come first), the active theme, then @font-face for plugins' and uploaded fonts. `version` names this content.
 */
export async function siteCss(): Promise<{ css: string; version: string }> {
  const theme = await activeTheme()
  await runtime() // plugins follow the current portalgoo.yaml
  const google = await googleFontsFor(theme)
  const css =
    (google ? `@import url("${google}");` : '') +
    (theme ? themeCss(theme) : '') +
    pluginFontCss() +
    (await fontFaceCss())
  return { css, version: createHash('sha256').update(css).digest('base64url').slice(0, 12) }
}
