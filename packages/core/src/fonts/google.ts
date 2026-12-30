/**
 * Google Fonts for themes (SPEC.md, Themes and Settings > Fonts). A family a theme names that isn't uploaded or
 * brought by a plugin is loaded from Google Fonts, if Google has it. The browser fetches the CSS from
 * fonts.googleapis.com and the files from fonts.gstatic.com; the CSP allows exactly those two.
 *
 * Google refuses a whole css2 request that asks for a weight or style a family doesn't have (Lora stops at 700,
 * Chewy has only 400), so the server reads Google's font list once a day and asks only for what each family offers.
 */

export const GOOGLE_CSS = 'https://fonts.googleapis.com'
export const GOOGLE_FILES = 'https://fonts.gstatic.com'
const METADATA_URL = 'https://fonts.google.com/metadata/fonts'

/** Family name -> the styles Google offers ("400", "700", "400i"), keyed by lower-case family. */
export type GoogleCatalog = Map<string, { family: string; styles: string[] }>

export function parseGoogleCatalog(text: string): GoogleCatalog {
  const data = JSON.parse(text.replace(/^\)\]\}'\s*/, '')) as {
    familyMetadataList?: Array<{ family?: unknown; fonts?: Record<string, unknown> }>
  }
  const out: GoogleCatalog = new Map()
  for (const f of data.familyMetadataList ?? []) {
    if (typeof f.family !== 'string') continue
    const styles = Object.keys(f.fonts ?? {}).filter((s) => /^[1-9]00i?$/.test(s))
    if (styles.length) out.set(f.family.toLowerCase(), { family: f.family, styles })
  }
  return out
}

/** `family=Outfit:wght@100;200;...` or `family=Lora:ital,wght@0,400;...;1,700`, with only the styles it has. */
function familyParam(family: string, styles: string[]): string {
  const name = encodeURIComponent(family).replace(/%20/g, '+')
  const upright = styles.filter((s) => !s.endsWith('i')).map(Number)
  const italic = styles.filter((s) => s.endsWith('i')).map((s) => Number(s.slice(0, -1)))
  const sort = (a: number[]) => [...new Set(a)].sort((x, y) => x - y)
  if (!italic.length) {
    const w = sort(upright)
    return w.length === 1 && w[0] === 400 ? `family=${name}` : `family=${name}:wght@${w.join(';')}`
  }
  const tuples = [...sort(upright).map((w) => `0,${w}`), ...sort(italic).map((w) => `1,${w}`)]
  return `family=${name}:ital,wght@${tuples.join(';')}`
}

/** The css2 URL for the families Google has, or null when it has none of them. */
export function googleFontsUrl(families: string[], catalog: GoogleCatalog): string | null {
  const params = families
    .map((f) => catalog.get(f.toLowerCase()))
    .filter((x): x is NonNullable<typeof x> => !!x)
    .map((x) => familyParam(x.family, x.styles))
  return params.length ? `${GOOGLE_CSS}/css2?${[...new Set(params)].join('&')}&display=swap` : null
}

const DAY = 24 * 60 * 60 * 1000
const RETRY = 10 * 60 * 1000
let cached: { at: number; catalog: GoogleCatalog | null } | null = null
let pending: Promise<GoogleCatalog | null> | null = null

/** Google's font list, fetched at most once a day (every 10 minutes after a failure). Null when unreachable. */
export async function googleCatalog(fetcher: typeof fetch = fetch): Promise<GoogleCatalog | null> {
  const now = Date.now()
  if (cached && now - cached.at < (cached.catalog ? DAY : RETRY)) return cached.catalog
  pending ??= (async () => {
    try {
      const res = await fetcher(METADATA_URL, { signal: AbortSignal.timeout(5000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const catalog = parseGoogleCatalog(await res.text())
      cached = { at: Date.now(), catalog: catalog.size ? catalog : null }
    } catch {
      // Keep the last good list if there is one; otherwise themes fall back to the system font until the next try.
      cached = { at: Date.now() - (cached?.catalog ? DAY - RETRY : 0), catalog: cached?.catalog ?? null }
    } finally {
      pending = null
    }
    return cached!.catalog
  })()
  return pending
}

/** For tests. */
export function resetGoogleCatalog() {
  cached = null
  pending = null
}
