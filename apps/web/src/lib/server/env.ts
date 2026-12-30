import 'server-only'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

/** Environment, read once (SPEC.md, Deployment > Environment). */
export function readEnv() {
  const cwd = process.cwd()
  const firstExisting = (...paths: string[]) =>
    paths.map((p) => resolve(/*turbopackIgnore: true*/ cwd, p)).find((p) => existsSync(/*turbopackIgnore: true*/ p)) ??
    resolve(/*turbopackIgnore: true*/ cwd, paths[0]!)
  return {
    databaseUrl: process.env.DATABASE_URL || 'file:./data/portalgoo.db',
    secretKey: process.env.PORTALGOO_SECRET_KEY,
    publicUrl: (process.env.PORTALGOO_PUBLIC_URL || 'http://localhost:3000').replace(/\/$/, ''),
    configDir: resolve(/*turbopackIgnore: true*/ cwd, process.env.PORTALGOO_CONFIG_DIR || './config'),
    builtinThemesDir: process.env.PORTALGOO_BUILTIN_THEMES_DIR
      ? resolve(/*turbopackIgnore: true*/ cwd, process.env.PORTALGOO_BUILTIN_THEMES_DIR)
      : firstExisting('./themes', '../../themes'),
    /** Cookies ignore the port: dev servers side by side on localhost each need their own prefix. */
    cookiePrefix: cookiePrefix(process.env.PORTALGOO_COOKIE_PREFIX),
    trustedHosts: (process.env.PORTALGOO_TRUSTED_HOSTS || '')
      .split(',')
      .map((h) => h.trim())
      .filter(Boolean),
  }
}
export type Env = ReturnType<typeof readEnv>

function cookiePrefix(v: string | undefined): string {
  if (!v) return 'portalgoo'
  if (!/^[a-z0-9][a-z0-9-]*$/.test(v))
    throw new Error(`PORTALGOO_COOKIE_PREFIX "${v}" must be lower-case letters, digits and dashes, like portalgoo-frontend.`)
  return v
}
