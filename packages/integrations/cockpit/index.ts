/**
 * Cockpit: link and status only (SPEC.md "v1 integrations"). Up when cockpit-ws answers its /ping endpoint with
 * `{"service": "cockpit"}`; it needs no login. Cockpit ships a self-signed certificate, hence `verifyTls`.
 */
import { defineIntegration } from '@portalgoo/core/integration'
import { z } from 'zod'
import { endpoint, getJson, tlsInit, verifyTlsOption } from '../src/lib'
import { iconPath } from '../src/icons'

const APP = 'Cockpit'

const options = z.object({
  url: z.string().url().describe('Address of Cockpit, like https://server.example.home:9090'),
  verifyTls: verifyTlsOption,
})

const ping = z.object({ service: z.literal('cockpit') })

export default defineIntegration({
  type: 'cockpit',
  name: 'Cockpit',
  icon: iconPath('cockpit'),
  category: 'system',
  docsUrl: 'https://cockpit-project.org',
  options,
  secrets: [],
  fields: {},
  defaultFields: [],
  async test(ctx) {
    await getJson(ctx, APP, endpoint(ctx.options.url, 'ping'), ping, tlsInit(ctx.options.verifyTls))
    return { ok: true, message: 'Connected to Cockpit' }
  },
  async fetchStats(ctx) {
    await getJson(ctx, APP, endpoint(ctx.options.url, 'ping'), ping, tlsInit(ctx.options.verifyTls))
    return { status: 'up', fields: {} }
  },
})
