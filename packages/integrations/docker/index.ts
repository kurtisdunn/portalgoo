/**
 * Docker Engine, through its API (https://docs.docker.com/reference/api/engine/): a TCP address (best through a
 * read-only socket proxy that allows CONTAINERS and VERSION) or the socket itself, `unix:///var/run/docker.sock`.
 * Counts containers by state; any container that is unhealthy or restarting makes the tile degraded.
 * Per-container CPU and memory come from the host agent, not from here.
 */
import { defineIntegration, type Ctx, type SafeFetchInit } from '@portalgoo/core/integration'
import { Agent } from 'undici'
import { z } from 'zod'
import { connected, endpoint, getJson, through } from '../src/lib'
import { iconPath } from '../src/icons'

const APP = 'Docker'

const options = z.object({
  url: z
    .string()
    .regex(/^(https?:\/\/|unix:\/\/\/)/, 'Use http://host:port or unix:///path/to/docker.sock')
    .describe('Docker API address, like http://192.168.1.10:2375 or unix:///var/run/docker.sock'),
})
type DockerCtx = Ctx<typeof options, never>

const version = z.object({ Version: z.string(), ApiVersion: z.string().optional() })
const containers = z.array(
  z.object({
    Names: z.array(z.string()).default([]),
    State: z.string(),
    Status: z.string().default(''),
  }),
)

const sockets = new Map<string, Agent>()
/** Base URL and fetch init: a unix socket is reached through an undici Agent with `socketPath`. */
function target(url: string): { base: string; init: SafeFetchInit } {
  if (!url.startsWith('unix://')) return { base: url, init: {} }
  const socketPath = url.slice('unix://'.length)
  let agent = sockets.get(socketPath)
  if (!agent) sockets.set(socketPath, (agent = new Agent({ connect: { socketPath } })))
  return { base: 'http://localhost', init: through(agent) }
}

const get = <S extends z.ZodType>(ctx: DockerCtx, path: string, schema: S, query?: Record<string, string>) => {
  const t = target(ctx.options.url)
  return getJson(ctx, APP, endpoint(t.base, path, query), schema, t.init)
}

const name = (c: { Names: string[] }) => (c.Names[0] ?? '?').replace(/^\//, '')

export default defineIntegration({
  type: 'docker',
  name: 'Docker',
  icon: iconPath('docker'),
  category: 'system',
  docsUrl: 'https://docs.docker.com/reference/api/engine/',
  options,
  secrets: [],
  fields: {
    running: { label: 'Running', format: 'integer' },
    stopped: { label: 'Stopped', format: 'integer', description: 'Created, exited or dead' },
    total: { label: 'Total', format: 'integer' },
    unhealthy: { label: 'Unhealthy', format: 'integer', description: 'Failing their health check, or restarting' },
  },
  defaultFields: ['running', 'stopped', 'total'],
  history: { running: { aggregate: 'min' } },
  async test(ctx) {
    const v = await get(ctx, 'version', version)
    return connected('Docker Engine', v.Version)
  },
  async fetchStats(ctx) {
    const list = await get(ctx, 'containers/json', containers, { all: 'true' })
    const running = list.filter((c) => c.State === 'running').length
    const bad = list.filter((c) => c.State === 'restarting' || /\(unhealthy\)/.test(c.Status))
    return {
      status: bad.length ? 'degraded' : 'up',
      fields: {
        running,
        stopped: list.filter((c) => ['created', 'exited', 'dead'].includes(c.State)).length,
        total: list.length,
        unhealthy: bad.length,
      },
      ...(bad.length ? { detail: `Needs a look: ${bad.map(name).join(', ')}` } : {}),
    }
  },
})
