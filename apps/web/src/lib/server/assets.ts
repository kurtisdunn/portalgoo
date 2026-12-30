import { readFile, stat } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'

/** File types served from the config's assets/ folder and plugins' assets, and nothing else. */
export const ASSET_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', // plugins' and uploaded fonts
}

export const MAX_ASSET_BYTES = 5_000_000

/** An SVG can carry script; served on its own it gets a policy that runs none and loads nothing. */
export const SVG_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'none'; sandbox"

export type AssetResult =
  | { ok: true; body: Uint8Array; headers: Record<string, string> }
  | { ok: false; status: 400 | 404 | 413; error: string }

/** Reads `<configDir>/assets/<parts>` for `GET /assets/...`. */
export const readAsset = (configDir: string, parts: string[]) => readAssetIn(resolve(configDir, 'assets'), parts)

/**
 * Reads `<folder>/<parts>`: the config's assets/ or a plugin's assets folder. Refuses anything that leaves the folder,
 * hidden files, folders, unknown types and files over 5 MB.
 */
export async function readAssetIn(folder: string, parts: string[]): Promise<AssetResult> {
  if (
    !parts.length ||
    parts.some((p) => !p || p.startsWith('.') || p.includes('\0') || p.includes('/') || p.includes('\\'))
  )
    return { ok: false, status: 400, error: 'Not a valid asset path.' }
  const root = resolve(folder)
  const path = resolve(join(root, ...parts))
  if (!path.startsWith(root + sep)) return { ok: false, status: 400, error: 'Not a valid asset path.' }
  const type = ASSET_TYPES[extname(path).toLowerCase()]
  if (!type) return { ok: false, status: 404, error: 'Only images are served from assets/.' }
  const info = await stat(/*turbopackIgnore: true*/ path).catch(() => null)
  if (!info?.isFile()) return { ok: false, status: 404, error: 'No such file in assets/.' }
  if (info.size > MAX_ASSET_BYTES) return { ok: false, status: 413, error: 'That file is over 5 MB.' }
  const body = new Uint8Array(await readFile(/*turbopackIgnore: true*/ path))
  const headers: Record<string, string> = {
    'Content-Type': type,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'public, max-age=3600',
    'Content-Length': String(body.byteLength),
  }
  if (type === 'image/svg+xml') headers['Content-Security-Policy'] = SVG_CSP
  return { ok: true, body, headers }
}
