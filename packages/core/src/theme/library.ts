import { readdir, readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { atomicWrite } from '../config/write'
import { parseColor, type RGB } from './color'
import { checkPalette, type PaletteReport } from './palette'
import { parseRegistryItem, parseThemeCss, slugify, themeNameFromCss, themeToCss, type Theme } from './parse'

export const BUILTIN_NAMES: Record<string, string> = { default: 'Default' }

export interface ThemeEntry {
  id: string
  name: string
  source: 'built-in' | 'plugin' | 'config'
  /** For a plugin's theme: the plugin's id. */
  plugin?: string
}

/** A theme an enabled plugin ships (example-pack's harbour): its CSS file, already resolved inside the plugin. */
export interface PluginThemeFile {
  id: string
  name?: string
  plugin: string
  path: string
}

export interface ThemeDirs {
  builtin: string // the repo's themes/ (copied into the image)
  config: string // <config dir>/themes
  plugins?: PluginThemeFile[] // themes of the plugins that are on
}

const ID = /^[a-z0-9][a-z0-9-]{0,47}$/

async function cssFiles(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).filter((f) => f.endsWith('.css')).sort()
  } catch {
    return []
  }
}

export async function listThemes(dirs: ThemeDirs): Promise<ThemeEntry[]> {
  const out: ThemeEntry[] = []
  for (const f of await cssFiles(dirs.builtin)) {
    const id = f.slice(0, -4)
    out.push({ id, name: BUILTIN_NAMES[id] ?? id, source: 'built-in' })
  }
  for (const p of dirs.plugins ?? [])
    if (ID.test(p.id) && !out.some((t) => t.id === p.id))
      out.push({ id: p.id, name: p.name ?? p.id, source: 'plugin', plugin: p.plugin })
  for (const f of await cssFiles(dirs.config)) {
    const id = f.slice(0, -4)
    if (!ID.test(id) || out.some((t) => t.id === id)) continue // a config theme can't shadow a built-in or a plugin's
    const css = await readFile(join(dirs.config, f), 'utf8')
    out.push({ id, name: themeNameFromCss(css) ?? id, source: 'config' })
  }
  return out
}

/** Reads and re-sanitises a theme. Built-ins go through the same parser, so the rendered CSS is always rebuilt. */
export async function readTheme(dirs: ThemeDirs, id: string): Promise<Theme | null> {
  if (!ID.test(id)) return null
  const fromPlugin = dirs.plugins?.find((p) => p.id === id)
  if (fromPlugin && !BUILTIN_NAMES[id]) {
    try {
      const { theme } = parseThemeCss(await readFile(fromPlugin.path, 'utf8'))
      return { id, name: fromPlugin.name ?? id, ...theme }
    } catch {
      /* fall through to the folders */
    }
  }
  for (const [dir, builtin] of [
    [dirs.builtin, true],
    [dirs.config, false],
  ] as const) {
    try {
      const css = await readFile(join(dir, `${id}.css`), 'utf8')
      const { theme } = parseThemeCss(css)
      return { id, name: builtin ? (BUILTIN_NAMES[id] ?? id) : (themeNameFromCss(css) ?? id), ...theme }
    } catch {
      /* try the next folder */
    }
  }
  return null
}

export async function saveTheme(dirs: ThemeDirs, theme: Theme): Promise<void> {
  if (!ID.test(theme.id)) throw new Error('Theme ids use lower-case letters, digits and dashes.')
  if (BUILTIN_NAMES[theme.id]) throw new Error(`"${theme.id}" is a built-in theme; pick another name.`)
  if (dirs.plugins?.some((p) => p.id === theme.id))
    throw new Error(`"${theme.id}" is a plugin's theme; pick another name.`)
  await atomicWrite(join(dirs.config, `${theme.id}.css`), themeToCss(theme))
}

export async function deleteTheme(dirs: ThemeDirs, id: string): Promise<void> {
  if (!ID.test(id) || BUILTIN_NAMES[id]) throw new Error("Built-in themes can't be removed.")
  await unlink(join(dirs.config, `${id}.css`))
}

/** tweakcn page links and registry links both end up at the registry JSON. */
export function registryUrlFor(link: string): URL {
  const url = new URL(link.trim())
  if (url.protocol !== 'https:') throw new Error('Use an https:// link.')
  if (url.hostname === 'tweakcn.com' || url.hostname === 'www.tweakcn.com') {
    const theme = url.searchParams.get('theme')
    const m = /^\/(?:r\/)?themes\/([^/]+?)(?:\.json)?\/?$/.exec(url.pathname)
    const id = m?.[1] ?? theme
    if (id) return new URL(`https://tweakcn.com/r/themes/${encodeURIComponent(id)}.json`)
  }
  return url
}

export interface ImportedTheme {
  theme: Theme
  dropped: string[]
  report: PaletteReport[]
}

export async function importFromText(text: string, name?: string): Promise<ImportedTheme> {
  const trimmed = text.trim()
  let parsed
  if (trimmed.startsWith('{')) {
    const r = parseRegistryItem(JSON.parse(trimmed))
    parsed = r
    name ??= r.name ? r.name.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : undefined
  } else parsed = parseThemeCss(trimmed)
  if (Object.keys(parsed.theme.light).length === 0)
    throw new Error('No theme variables found. Paste the CSS from tweakcn\'s "Code" panel, or its registry JSON.')
  const finalName = (name ?? themeNameFromCss(trimmed) ?? 'Imported theme').slice(0, 60)
  const theme: Theme = { id: slugify(finalName), name: finalName, ...parsed.theme }
  return { theme, dropped: parsed.dropped, report: paletteReports(theme) }
}

export async function importFromUrl(
  link: string,
  name?: string,
  fetcher: typeof fetch = fetch,
): Promise<ImportedTheme> {
  const url = registryUrlFor(link)
  const res = await fetcher(url, {
    signal: AbortSignal.timeout(10_000),
    redirect: 'follow',
    headers: { accept: 'application/json, text/css' },
  })
  if (!res.ok) throw new Error(`${url.hostname} answered ${res.status}. Check the link.`)
  const text = await res.text()
  if (text.length > 200_000) throw new Error('That file is too big to be a theme.')
  return importFromText(text, name)
}

/** The chart palette (--chart-1..5) checked against cards, in light and dark. */
export function paletteReports(theme: Theme): PaletteReport[] {
  const pick = (vars: Record<string, string>, fallback: Record<string, string>) => {
    const colors = [1, 2, 3, 4, 5].map((i) => vars[`chart-${i}`] ?? fallback[`chart-${i}`]).filter(Boolean) as string[]
    const rgb = colors.map(parseColor)
    const surface = parseColor(vars.card ?? vars.background ?? fallback.card ?? '#ffffff')
    return rgb.every(Boolean) && surface ? { colors: rgb as RGB[], surface } : null
  }
  const out: PaletteReport[] = []
  const light = pick(theme.light, {})
  if (light) out.push(checkPalette(light.colors, light.surface, 'light'))
  const dark = pick(theme.dark, theme.light)
  if (dark && Object.keys(theme.dark).length) out.push(checkPalette(dark.colors, dark.surface, 'dark'))
  return out
}
