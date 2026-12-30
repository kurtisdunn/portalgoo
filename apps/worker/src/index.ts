import { ConfigStore } from '@portalgoo/core/config'
import { createLogger } from '@portalgoo/core/log'
import { envNameFor, parseKey } from '@portalgoo/core/secrets'
import { connect, SecretStore } from '@portalgoo/db'
import { resolve } from 'node:path'
import { historyJobs } from './jobs/history'
import { collectorsJob } from './jobs/collectors'
import { hostsJob } from './jobs/hosts'
import { integrationHistoryJob } from './jobs/integration-history'
import { watchJob } from './jobs/watch'
import { bundledPluginLoader } from '@portalgoo/plugins-bundled'
import { Worker } from './worker'

const log = createLogger('portalgoo-worker')
const conn = connect(process.env.DATABASE_URL, {
  onPoolError: (err) =>
    log.warn({ err: err.message }, 'A database connection was closed; the next query opens a new one'),
})
const config = new ConfigStore(resolve(process.env.PORTALGOO_CONFIG_DIR || './config'), process.env, {
  info: (m) => log.info(m),
  warn: (m) => log.warn(m),
})
// Secrets for integration history: env first, then the encrypted store (needs PORTALGOO_SECRET_KEY, as the web has).
let store: SecretStore | null = null
try {
  store = new SecretStore(conn, parseKey(process.env.PORTALGOO_SECRET_KEY))
} catch {
  log.warn('PORTALGOO_SECRET_KEY is not set for the worker; integration history can only use PORTALGOO_SECRET_* variables')
}
const secret = async (name: string) => (store ? store.get(name) : (process.env[envNameFor(name)] ?? null))
const plugins = bundledPluginLoader()
const enabled = () => config.current.config?.settings.plugins ?? []

const worker = new Worker(conn, config, log, [
  ...historyJobs(),
  hostsJob(),
  integrationHistoryJob({ registry: () => plugins(enabled()).integrations, secret }),
  collectorsJob(() => plugins(enabled())),
  watchJob({ registry: () => plugins(enabled()).integrations, secret, publicUrl: process.env.PORTALGOO_PUBLIC_URL }),
])

async function shutdown(signal: string) {
  log.info({ signal }, 'Worker stopping')
  await worker.stop()
  await conn.destroy()
  process.exit(0)
}
process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))

worker.start().then(
  () => log.info({ database: conn.describe }, 'Worker started'),
  (e) => {
    log.error({ err: (e as Error).message }, 'Worker could not start')
    process.exit(1)
  },
)
