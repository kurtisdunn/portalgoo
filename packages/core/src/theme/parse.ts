/**
 * Themes are tweakcn exports: shadcn CSS variables in :root and .dark. Portalgoo keeps only custom properties and
 * rebuilds the CSS from them, so a pasted theme can't add selectors, imports or remote content (SPEC.md, Themes).
 */

export interface Theme {
  id: string
  name: string
  light: Record<string, string> // without the leading "--"
  dark: Record<string, string>
}

export interface ParseResult {
  theme: Omit<Theme, 'id' | 'name'>
  dropped: string[] // what was ignored, in plain words, for the import dialog
}

const NAME = /^--[a-zA-Z0-9-]+$/
const UNSAFE = /url\s*\(|expression\s*\(|@import|javascript:|[<>{}\\;]/i
/** From @theme inline, only real values are kept (not the var() mappings shadcn puts there). */
const INLINE_KEEP = /^--(font-|radius$|shadow|tracking-|spacing$)/

export function isSafeValue(v: string): boolean {
  return v.length > 0 && v.length <= 300 && !UNSAFE.test(v)
}

function stripComments(css: string) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

/** Top-level blocks as [prelude, body], handling nested braces and quoted strings. */
function blocks(css: string): Array<[string, string]> {
  const out: Array<[string, string]> = []
  let i = 0
  while (i < css.length) {
    const open = css.indexOf('{', i)
    if (open < 0) break
    const prelude = css.slice(i, open).split(/[;}]/).pop()!.trim()
    let depth = 1
    let j = open + 1
    let quote: string | null = null
    for (; j < css.length && depth > 0; j++) {
      const c = css[j]
      if (quote) {
        if (c === quote && css[j - 1] !== '\\') quote = null
      } else if (c === '"' || c === "'") quote = c
      else if (c === '{') depth++
      else if (c === '}') depth--
    }
    out.push([prelude, css.slice(open + 1, j - 1)])
    i = j
  }
  return out
}

function declarations(body: string): Array<[string, string]> {
  const out: Array<[string, string]> = []
  let depth = 0
  let start = 0
  let quote: string | null = null
  const push = (s: string) => {
    const k = s.indexOf(':')
    if (k > 0)
      out.push([
        s.slice(0, k).trim(),
        s
          .slice(k + 1)
          .trim()
          .replace(/\s*!important$/, ''),
      ])
  }
  for (let i = 0; i < body.length; i++) {
    const c = body[i]
    if (quote) {
      if (c === quote) quote = null
    } else if (c === '"' || c === "'") quote = c
    else if (c === '(') depth++
    else if (c === ')') depth--
    else if (c === ';' && depth === 0) {
      push(body.slice(start, i))
      start = i + 1
    }
  }
  push(body.slice(start))
  return out
}

export function parseThemeCss(css: string): ParseResult {
  const light: Record<string, string> = {}
  const dark: Record<string, string> = {}
  const inline: Record<string, string> = {}
  const dropped = new Set<string>()

  const take = (body: string, into: Record<string, string>, filter?: RegExp) => {
    for (const [name, value] of declarations(body)) {
      if (!NAME.test(name)) {
        dropped.add(`the "${name}" property (only CSS variables are kept)`)
        continue
      }
      if (filter && !filter.test(name)) continue
      if (filter && /var\(/.test(value)) continue
      if (!isSafeValue(value)) {
        dropped.add(`${name} (its value isn't allowed)`)
        continue
      }
      into[name.slice(2)] = value
    }
  }

  const walk = (css: string) => {
    for (const [prelude, body] of blocks(css)) {
      const sel = prelude.replace(/\s+/g, ' ')
      if (sel === ':root' || sel === 'html' || sel === ':root, :host') take(body, light)
      else if (/^(:root)?\.dark(:root)?$|^html\.dark$|^\.dark, ?\.dark \*$/.test(sel)) take(body, dark)
      else if (/^@theme( inline)?$/.test(sel)) take(body, inline, INLINE_KEEP)
      else if (/^@layer /.test(sel)) walk(body)
      else if (/^@media \(prefers-color-scheme: ?dark\)$/.test(sel)) {
        for (const [inner, innerBody] of blocks(body)) if (inner === ':root') take(innerBody, dark)
      } else dropped.add(`the "${sel}" block (only :root, .dark and @theme are read)`)
    }
  }
  walk(stripComments(css))
  for (const [k, v] of Object.entries(inline)) if (!(k in light)) light[k] = v
  return { theme: { light, dark }, dropped: [...dropped] }
}

/** tweakcn / shadcn registry item: { name, cssVars: { theme, light, dark } }. */
export function parseRegistryItem(json: unknown): ParseResult & { name?: string } {
  const item = json as { name?: unknown; cssVars?: Record<string, Record<string, unknown>> }
  if (!item || typeof item !== 'object' || !item.cssVars) throw new Error("That isn't a theme: it has no cssVars.")
  const light: Record<string, string> = {}
  const dark: Record<string, string> = {}
  const dropped: string[] = []
  const take = (src: Record<string, unknown> | undefined, into: Record<string, string>) => {
    for (const [k, v] of Object.entries(src ?? {})) {
      const name = k.replace(/^--/, '')
      if (typeof v !== 'string' || !NAME.test('--' + name) || !isSafeValue(v)) dropped.push(`--${name}`)
      else into[name] = v
    }
  }
  take(item.cssVars.theme, light)
  take(item.cssVars.light, light)
  take(item.cssVars.dark, dark)
  return { theme: { light, dark }, dropped, name: typeof item.name === 'string' ? item.name : undefined }
}

export function themeToCss(theme: Theme): string {
  const block = (sel: string, vars: Record<string, string>) =>
    `${sel} {\n${Object.entries(vars)
      .map(([k, v]) => `  --${k}: ${v};`)
      .join('\n')}\n}\n`
  const header = `/* ${theme.name.replace(/\*\//g, '')}: Portalgoo theme (tweakcn format). */\n`
  return header + block(':root', theme.light) + block('.dark', theme.dark)
}

/** A file-name-safe id from a theme name: "Amethyst Haze" -> "amethyst-haze". */
export function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'theme'
  )
}

export function themeNameFromCss(css: string): string | undefined {
  const m = /^\s*\/\*\s*([^:*]+?)\s*(?::|\*\/)/.exec(css)
  return m?.[1]?.trim()
}
