/**
 * Home Assistant, through its REST API (https://developers.home-assistant.io/docs/api/rest/) with a long-lived
 * access token. Counts come from /api/states: people at home, lights on, automations on, updates waiting (update
 * entities that are "on"), and entities unavailable.
 */
import { defineIntegration, secretOption, type Ctx } from '@portalgoo/core/integration'
import { z } from 'zod'
import { connected, endpoint, getJson, LIBRARY_MAX_BYTES } from '../src/lib'
import { iconPath } from '../src/icons'

const APP = 'Home Assistant'

const options = z.object({
  url: z.string().url().describe('Address of Home Assistant, like http://homeassistant.example.home:8123'),
  token: secretOption('Long-lived access token, from your profile > Security'),
})
type HaCtx = Ctx<typeof options, 'token'>

const config = z.object({ version: z.string(), location_name: z.string().optional() })
const states = z.array(z.object({ entity_id: z.string(), state: z.string() }))

const get = <S extends z.ZodType>(ctx: HaCtx, path: string, schema: S, maxBytes?: number) =>
  getJson(ctx, APP, endpoint(ctx.options.url, path), schema, {
    headers: { authorization: `Bearer ${ctx.secrets.token}` },
    credential: 'token',
    maxBytes,
  })

export default defineIntegration({
  type: 'homeassistant',
  name: 'Home Assistant',
  icon: iconPath('homeassistant'),
  category: 'home',
  docsUrl: 'https://www.home-assistant.io',
  options,
  secrets: ['token'],
  fields: {
    people_home: { label: 'People home', format: 'integer' },
    lights_on: { label: 'Lights on', format: 'integer' },
    automations_on: { label: 'Automations on', format: 'integer' },
    updates: { label: 'Updates', format: 'integer', description: 'Updates waiting to install' },
    entities_unavailable: {
      label: 'Unavailable',
      format: 'integer',
      description: 'Entities Home Assistant cannot reach',
    },
    version: { label: 'Version', format: 'text' },
  },
  defaultFields: ['people_home', 'lights_on', 'automations_on', 'updates'],
  history: { lights_on: { aggregate: 'max' }, people_home: { aggregate: 'max' } },
  async test(ctx) {
    const c = await get(ctx, 'api/config', config)
    return connected(APP, c.version)
  },
  async fetchStats(ctx) {
    const [list, c] = await Promise.all([
      get(ctx, 'api/states', states, LIBRARY_MAX_BYTES),
      ctx.cache.getOrSet('config', 60 * 60_000, () => get(ctx, 'api/config', config)),
    ])
    const count = (domain: string, state: string) =>
      list.filter((e) => e.entity_id.startsWith(`${domain}.`) && e.state === state).length
    return {
      status: 'up',
      fields: {
        people_home: count('person', 'home'),
        lights_on: count('light', 'on'),
        automations_on: count('automation', 'on'),
        updates: count('update', 'on'),
        entities_unavailable: list.filter((e) => e.state === 'unavailable').length,
        version: c.version,
      },
    }
  },
})
