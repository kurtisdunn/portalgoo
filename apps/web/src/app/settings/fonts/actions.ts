'use server'

import { deleteFont, FontError, MAX_FONT_BYTES, saveFont } from '@portalgoo/core/fonts'
import { revalidatePath } from 'next/cache'
import { fontsDir } from '@/lib/server/fonts'
import { runtime } from '@/lib/server/runtime'
import { requireAdmin } from '@/lib/server/session'

export type FontResult = { ok: true; message: string } | { ok: false; error: string }

/** One WOFF2 file per call (server action bodies are capped at 3 MB in next.config.ts). */
export async function uploadFont(form: FormData): Promise<FontResult> {
  await requireAdmin()
  const rt = await runtime()
  if (!rt.config.current.writable)
    return { ok: false, error: "The config folder is read-only, so fonts can't be added here." }
  const file = form.get('file')
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: 'Choose a .woff2 file.' }
  if (file.size > MAX_FONT_BYTES)
    return { ok: false, error: `${file.name} is over 2 MB. Upload a subset, like Latin only.` }
  try {
    const font = await saveFont(await fontsDir(), Buffer.from(await file.arrayBuffer()))
    rt.log.info({ font: font.file }, 'Font added')
    revalidatePath('/', 'layout')
    return { ok: true, message: `Added ${font.family}.` }
  } catch (e) {
    return {
      ok: false,
      error: e instanceof FontError ? `${file.name}: ${e.message}` : `Couldn't save: ${(e as Error).message}`,
    }
  }
}

export async function removeFont(file: string): Promise<FontResult> {
  await requireAdmin()
  const rt = await runtime()
  if (!rt.config.current.writable) return { ok: false, error: 'The config folder is read-only.' }
  try {
    await deleteFont(await fontsDir(), String(file))
    rt.log.info({ font: file }, 'Font removed')
    revalidatePath('/', 'layout')
    return { ok: true, message: 'Font removed.' }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}
