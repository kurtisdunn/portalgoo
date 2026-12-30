'use server'

import { ConfigWriteError, updateConfigFile } from '@portalgoo/core/config'
import {
  deleteTheme,
  importFromText,
  importFromUrl,
  readTheme,
  saveTheme,
  type PaletteReport,
} from '@portalgoo/core/theme'
import { revalidatePath } from 'next/cache'
import { runtime } from '@/lib/server/runtime'
import { requireAdmin } from '@/lib/server/session'

export type ActionResult = { ok: true; message: string } | { ok: false; error: string }

export async function applyTheme(id: string): Promise<ActionResult> {
  await requireAdmin()
  const rt = await runtime()
  if (!(await readTheme(rt.themeDirs, id))) return { ok: false, error: `There's no theme called "${id}".` }
  try {
    await updateConfigFile(rt.env.configDir, 'portalgoo', (doc) => doc.set('theme', id), {
      expectedHash: rt.config.current.files?.portalgoo.hash,
    })
    await rt.config.reload()
    revalidatePath('/', 'layout')
    return { ok: true, message: 'Theme changed.' }
  } catch (e) {
    return { ok: false, error: e instanceof ConfigWriteError ? e.message : `Couldn't save: ${(e as Error).message}` }
  }
}

export async function removeTheme(id: string): Promise<ActionResult> {
  await requireAdmin()
  const rt = await runtime()
  if (rt.config.current.config?.settings.theme === id)
    return { ok: false, error: 'That theme is in use. Pick another first.' }
  try {
    await deleteTheme(rt.themeDirs, id)
    revalidatePath('/settings/theme')
    return { ok: true, message: 'Theme removed.' }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

export type ImportState =
  | { status: 'idle' }
  | { status: 'error'; error: string }
  | { status: 'saved'; id: string; name: string; dropped: string[]; report: PaletteReport[] }

export async function importTheme(_prev: ImportState, form: FormData): Promise<ImportState> {
  await requireAdmin()
  const rt = await runtime()
  if (!rt.config.current.writable)
    return { status: 'error', error: "The config folder is read-only, so themes can't be added here." }
  const mode = String(form.get('mode'))
  const name = String(form.get('name') ?? '').trim() || undefined
  try {
    const imported =
      mode === 'link'
        ? await importFromUrl(String(form.get('url') ?? ''), name)
        : await importFromText(String(form.get('css') ?? ''), name)
    await saveTheme(rt.themeDirs, imported.theme)
    rt.log.info({ theme: imported.theme.id }, 'Theme added')
    revalidatePath('/settings/theme')
    return {
      status: 'saved',
      id: imported.theme.id,
      name: imported.theme.name,
      dropped: imported.dropped,
      report: imported.report,
    }
  } catch (e) {
    const msg = (e as Error).message
    return {
      status: 'error',
      error: msg.startsWith('Invalid URL') ? "That isn't a link. Paste the full https:// address." : msg,
    }
  }
}
