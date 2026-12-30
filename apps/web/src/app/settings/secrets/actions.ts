'use server'

import { revalidatePath } from 'next/cache'
import { runtime } from '@/lib/server/runtime'
import { requireAdmin } from '@/lib/server/session'

/**
 * Settings > Keys and passwords (SPEC.md, Secrets). Values go in and never come back out: nothing here returns or logs one.
 * The runtime's secret store rebuilds auth after every write, so a new SSO client secret applies straight away.
 */

export type SecretResult =
  | { ok: true; message: string }
  | { ok: false; error: string; /** It's already stored: ask before replacing. */ exists?: boolean }

/**
 * Up to 200 characters: room for the integration forms' `<instance id>__<option>` names, and well inside the
 * secrets table's varchar(255) key on all three databases (ASCII only, so 255 bytes even in MySQL's utf8mb4).
 */
const MAX_NAME = 200
const NAME = new RegExp(`^[a-z0-9_]{1,${MAX_NAME}}$`)
const MAX_VALUE = 8192

/** Set a secret. One that's already stored is only overwritten with `replace: true`, so adding never clobbers. */
export async function setSecretAction(input: { name: string; value: string; replace?: boolean }): Promise<SecretResult> {
  const admin = await requireAdmin()
  const name = String(input.name ?? '').trim()
  const value = String(input.value ?? '')
  if (!NAME.test(name)) return { ok: false, error: `Secret names use lower-case letters, digits and _, up to ${MAX_NAME}.` }
  if (name === 'key')
    return { ok: false, error: '"key" is reserved: PORTALGOO_SECRET_KEY is the master key. Pick another name.' }
  if (!value) return { ok: false, error: 'Enter the value.' }
  if (value.length > MAX_VALUE) return { ok: false, error: 'That value is too long (8 KB at most).' }
  const rt = await runtime()
  try {
    const existing = (await rt.secrets.list()).find((s) => s.name === name)
    if (existing?.source === 'environment')
      return {
        ok: false,
        error: `${name} comes from the environment (PORTALGOO_SECRET_${name.toUpperCase()}), which wins. Change it there.`,
      }
    if (existing && input.replace !== true)
      return { ok: false, exists: true, error: `${name} is already set. Replace its value?` }
    await rt.secrets.set(name, value)
    rt.log.info({ by: admin.id, secret: name }, existing ? 'Secret replaced' : 'Secret set')
    revalidatePath('/settings', 'layout')
    return { ok: true, message: existing ? `Replaced ${name}.` : `Saved ${name}.` }
  } catch (e) {
    return { ok: false, error: `Couldn't save: ${(e as Error).message}` }
  }
}

export async function deleteSecretAction(name: string): Promise<SecretResult> {
  const admin = await requireAdmin()
  const rt = await runtime()
  try {
    if (!(await rt.secrets.delete(String(name)))) return { ok: false, error: `${name} isn't stored in Portalgoo.` }
    rt.log.info({ by: admin.id, secret: name }, 'Secret deleted')
    revalidatePath('/settings', 'layout')
    return { ok: true, message: `Deleted ${name}.` }
  } catch (e) {
    return { ok: false, error: `Couldn't delete: ${(e as Error).message}` }
  }
}
