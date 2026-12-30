import 'server-only'
import { createAuth, migrateAuth, type Auth, type AuthSettings, type OidcSettings } from '@portalgoo/auth'
import { ConfigStore, type PortalgooConfig } from '@portalgoo/core/config'
import { createLogger, type Logger } from '@portalgoo/core/log'
import { parseKey } from '@portalgoo/core/secrets'
import type { ThemeDirs } from '@portalgoo/core/theme'
import { connect, migratePlugins, migrateToLatest, SecretStore, waitForDatabase, type Connection } from '@portalgoo/db'
import { bundledPluginLoader } from '@portalgoo/plugins-bundled'
import { nextCookies } from 'better-auth/next-js'
import { join } from 'node:path'
import { readEnv, type Env } from './env'

/**
 * Everything the web process holds for its lifetime: database, config, auth, secrets. Created once and kept on
 * globalThis so dev hot reloads don't open a new pool each time.
 */
export interface Runtime {
  env: Env
  log: Logger
  conn: Connection
  config: ConfigStore
  /** Rebuilt when the single sign-on settings change (portalgoo.yaml or its client secret), so read it per request. */
  auth: Auth
  /** The single sign-on settings in use, or why it's off. */
  oidc: { settings: OidcSettings | null; problem: string | null }
  /** Rebuilds auth from the current config and secrets. Secret writes through `secrets` call it themselves. */
  reloadAuth(): Promise<void>
  secrets: SecretStore
  themeDirs: ThemeDirs
  startedAt: number
}

/** The usable SSO settings from portalgoo.yaml, or the reason they can't be used. */
async function oidcFrom(
  config: PortalgooConfig | null,
  secrets: SecretStore,
): Promise<{ settings: OidcSettings | null; problem: string | null }> {
  const o = config?.settings.auth.oidc
  if (!o?.enabled) return { settings: null, problem: null }
  if (!o.issuer || !o.clientId)
    return { settings: null, problem: 'auth.oidc in portalgoo.yaml needs an issuer and a clientId.' }
  let clientSecret: string | undefined
  if (o.clientSecret) {
    clientSecret = (await secrets.get(o.clientSecret.secret)) ?? undefined
    if (!clientSecret)
      return { settings: null, problem: `The secret "${o.clientSecret.secret}" for single sign-on isn't set.` }
  }
  return {
    settings: {
      name: o.name,
      issuer: o.issuer,
      clientId: o.clientId,
      clientSecret,
      scopes: o.scopes,
      groupsClaim: o.groupsClaim,
      adminGroups: o.adminGroups,
      viewerGroups: o.viewerGroups,
    },
    problem: null,
  }
}

const g = globalThis as unknown as { __portalgooRuntime?: Promise<Runtime>; __portalgooRuntimeReady?: Runtime }

async function init(): Promise<Runtime> {
  const env = readEnv()
  const log = createLogger('portalgoo-web')
  const secretKey = parseKey(env.secretKey) // throws with a clear message if missing
  const conn = connect(env.databaseUrl, {
    onPoolError: (err) =>
      log.warn({ err: err.message }, 'A database connection was closed; the next query opens a new one'),
  })
  try {
    // The database may be restarting (an update on its host) when this process starts: wait for it rather than fail.
    await waitForDatabase(conn, { log })
    return await start(env, log, secretKey, conn)
  } catch (e) {
    await conn.destroy().catch(() => {}) // the next request starts over with a new pool
    throw e
  }
}

async function start(env: Env, log: Logger, secretKey: Buffer, conn: Connection): Promise<Runtime> {
  const ran = await migrateToLatest(conn)
  const authSettings: AuthSettings = {
    conn,
    secretKey,
    publicUrl: env.publicUrl,
    cookiePrefix: env.cookiePrefix,
    trustedOrigins: env.trustedHosts.map((h) => (h.includes('://') ? h : `https://${h}`)),
  }
  const authTables = await migrateAuth(authSettings)
  if (ran.length || authTables.length) log.info({ migrations: ran, authTables }, 'Database updated')
  const config = new ConfigStore(env.configDir, process.env, {
    info: (m) => log.info(m),
    warn: (m) => log.warn(m),
  })
  await config.reload()
  config.watch()
  // Tables of the plugins that are on: at start, and again when portalgoo.yaml turns one on.
  const loadPlugins = bundledPluginLoader()
  let pluginSet = ''
  const runPluginMigrations = async () => {
    const enabled = config.current.config?.settings.plugins ?? []
    if (enabled.join(',') === pluginSet) return
    pluginSet = enabled.join(',')
    const done = await migratePlugins(conn, loadPlugins(enabled).migrations)
    if (done.length) log.info({ migrations: done }, 'Plugin tables updated')
  }
  await runPluginMigrations()
  config.onChange(() => void runPluginMigrations().catch((e) => log.error({ err: e }, 'A plugin migration failed')))
  const secrets = new SecretStore(conn, secretKey)
  // Any secret written or deleted, from any page, may be the SSO client secret: rebuild auth after it (a no-op when
  // the SSO settings come out the same), so a new client secret applies without a restart.
  const setSecret = secrets.set.bind(secrets)
  const deleteSecret = secrets.delete.bind(secrets)
  // A failed rebuild is logged, never reported as a failed write: the value is stored either way.
  const reloadQuietly = () => rt.reloadAuth().catch((e) => log.error({ err: e }, 'Rebuilding auth failed'))
  secrets.set = async (name, value) => {
    await setSecret(name, value)
    await reloadQuietly()
  }
  secrets.delete = async (name) => {
    const deleted = await deleteSecret(name)
    await reloadQuietly()
    return deleted
  }
  // Reloads run one at a time, each reading the state current when it starts, so a slow older reload can't put
  // back a client secret a newer one replaced.
  let reloading: Promise<void> = Promise.resolve()
  const build = (oidc: OidcSettings | null) =>
    createAuth({
      ...authSettings,
      plugins: [nextCookies()],
      oidc,
      onLastAdminKept: (userId) =>
        log.warn({ userId }, "Single sign-on groups would remove the last admin; they're kept as admin"),
    })
  let oidc = await oidcFrom(config.current.config, secrets)
  if (oidc.problem) log.warn(oidc.problem)
  const rt: Runtime = {
    env,
    log,
    conn,
    config,
    auth: build(oidc.settings),
    get oidc() {
      return oidc
    },
    reloadAuth() {
      const run = reloading.catch(() => {}).then(() => reloadOnce())
      reloading = run
      return run
    },
    secrets,
    get themeDirs(): ThemeDirs {
      const enabled = config.current.config?.settings.plugins ?? []
      return {
        builtin: env.builtinThemesDir,
        config: join(env.configDir, 'themes'),
        plugins: loadPlugins(enabled).themes.map((t) => ({ id: t.id, name: t.name, plugin: t.plugin, path: t.path })),
      }
    },
    startedAt: Date.now(),
  }
  async function reloadOnce() {
    const next = await oidcFrom(config.current.config, secrets)
    if (JSON.stringify(next) === JSON.stringify(oidc)) return
    if (next.problem && next.problem !== oidc.problem) log.warn(next.problem)
    else if (!next.problem) log.info(next.settings ? 'Single sign-on is on' : 'Single sign-on is off')
    oidc = next
    rt.auth = build(next.settings)
  }
  config.onChange(() => void rt.reloadAuth().catch((e) => log.error({ err: e }, 'Rebuilding auth failed')))
  log.info({ database: conn.describe, config: env.configDir, publicUrl: env.publicUrl }, 'Portalgoo started')
  g.__portalgooRuntimeReady = rt
  return rt
}

export function runtime(): Promise<Runtime> {
  g.__portalgooRuntime ??= init().catch((e) => {
    g.__portalgooRuntime = undefined // let the next request try again
    throw e
  })
  return g.__portalgooRuntime
}

/** The runtime once it has started, for synchronous readers (the integration registry); null before that. */
export function runtimeIfReady(): Runtime | null {
  return g.__portalgooRuntimeReady ?? null
}
