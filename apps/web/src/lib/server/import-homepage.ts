import 'server-only'
import {
  formatReport,
  importHomepage as runImport,
  writeImport,
  type ImportedSecret,
} from '@portalgoo/importer-homepage'
import { stat } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { requireAdmin } from './session'

/**
 * Server side of Settings > About > Import (SPEC.md "Homepage importer"), for the settings page to call from its
 * server actions. Admin only. `importHomepage` reads a Homepage config folder on the server and returns what an import
 * would produce, writing nothing; `writeHomepageImport` writes it into a new folder, never over an existing config.
 * Secret values are never read into the result: Homepage variables and plain-text secrets both become references.
 */
export interface HomepageImportSummary {
  ok: true
  groups: number
  tiles: number
  integrations: number
  /** Secrets to set, with the environment variables that would satisfy them. */
  secrets: ImportedSecret[]
  /** Plain-words notes: what wasn't imported, what to check or copy. */
  report: string[]
  /** Problems the result has against Portalgoo's schemas; writing needs `force` when there are any. */
  problems: string[]
  /** The YAML that would be written, by file name, for a preview. */
  files: Record<string, string>
  /** The whole report as the CLI prints it. */
  text: string
}

export type HomepageImportResult = HomepageImportSummary | { ok: false; error: string }

async function folder(dir: string): Promise<string> {
  if (typeof dir !== 'string' || !dir.trim() || !isAbsolute(dir.trim()))
    throw new Error('Give the full path of the Homepage config folder on the server, like /srv/homepage/config.')
  const p = resolve(dir.trim())
  const s = await stat(p).catch(() => null)
  if (!s?.isDirectory()) throw new Error(`${p} isn't a folder on the server.`)
  return p
}

/** Reads a Homepage config folder and returns the import it would make. Writes nothing. */
export async function importHomepage(dir: string): Promise<HomepageImportResult> {
  await requireAdmin()
  try {
    const r = await runImport(await folder(dir))
    return {
      ok: true,
      groups: r.config.dashboard.groups.length,
      tiles: r.config.dashboard.groups.reduce((n, g) => n + g.tiles.length, 0),
      integrations: r.config.integrations.length,
      secrets: r.secrets,
      report: r.report,
      problems: r.problems,
      files: r.files,
      text: formatReport(r),
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** Imports and writes the result into `outDir`, a new or empty folder. Refuses when the result has problems unless `force`. */
export async function writeHomepageImport(
  dir: string,
  outDir: string,
  opts: { force?: boolean } = {},
): Promise<{ ok: true; written: string[]; text: string } | { ok: false; error: string }> {
  await requireAdmin()
  try {
    const r = await runImport(await folder(dir))
    if (r.problems.length && !opts.force)
      return { ok: false, error: `The import has problems, so nothing was written:\n${r.problems.join('\n')}` }
    if (!isAbsolute(outDir)) return { ok: false, error: 'Give the full path of the new config folder on the server.' }
    return { ok: true, written: await writeImport(r, resolve(outDir)), text: formatReport(r) }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}
