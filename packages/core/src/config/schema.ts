import { z } from 'zod'

/** Durations like "15s", "5m", "2d", "52w". Parsed to seconds. */
export const DURATION_PATTERN = /^(\d+)(s|m|h|d|w)$/
const DURATION = DURATION_PATTERN
const UNIT_SECONDS = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 } as const

export function parseDuration(value: string): number {
  const m = DURATION.exec(value)
  if (!m) throw new Error(`"${value}" isn't a duration. Use a number and a unit, like 15s, 5m, 2d.`)
  return Number(m[1]) * UNIT_SECONDS[m[2] as keyof typeof UNIT_SECONDS]
}

export const duration = z
  .string()
  .regex(DURATION, 'Use a number and a unit, like 15s, 5m, 2d')
  .describe('A duration: a number and s, m, h, d or w')

const slug = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*$/, 'Use lower-case letters, digits and dashes, starting with a letter or digit')

/** A reference to a secret held in the environment (PORTALGOO_SECRET_<NAME>) or Portalgoo's encrypted store. */
export const secretRef = z
  .object({
    secret: z
      .string()
      .regex(/^[a-z0-9_]+$/, 'Secret names use lower-case letters, digits and _')
      .refine((n) => n !== 'key', '"key" is reserved (PORTALGOO_SECRET_KEY is the master key). Pick another name'),
  })
  .strict()
  .describe('A secret, by name. Set it in Settings > Keys and passwords or as PORTALGOO_SECRET_<NAME>')
export type SecretRef = z.infer<typeof secretRef>

export const timeRange = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-4]):[0-5]\d$/, 'Use HH:MM-HH:MM, like 00:00-12:00')

// ---------------------------------------------------------------------------------------------- portalgoo.yaml

export const portalgooFile = z
  .object({
    title: z.string().min(1).default('Portalgoo'),
    description: z.string().optional(),
    icon: z.string().optional().describe('Path to an image in assets/, used as favicon and in the header'),
    theme: z.string().default('default').describe('A built-in theme or a file name in themes/, without .css'),
    colorScheme: z.enum(['system', 'light', 'dark']).default('system'),
    maxColumns: z.number().int('Use a whole number').min(1, 'Use 1 to 8 columns').max(8, 'Use 1 to 8 columns').default(4),
    auth: z
      .object({
        publicView: z.boolean().default(false).describe('Anyone who can reach Portalgoo may view the dashboard'),
        oidc: z
          .object({
            enabled: z.boolean().default(false),
            name: z.string().default('Single sign-on').describe('Shown on the login button: "Sign in with <name>"'),
            issuer: z
              .string()
              .url()
              .optional()
              .describe('The provider\'s issuer URL; Portalgoo reads <issuer>/.well-known/openid-configuration'),
            clientId: z.string().optional(),
            clientSecret: secretRef.optional(),
            scopes: z.array(z.string()).default(['openid', 'profile', 'email', 'groups']),
            groupsClaim: z.string().default('groups').describe('The profile claim that lists the person\'s groups'),
            adminGroups: z
              .array(z.string())
              .default([])
              .describe('Members are admins, everyone else a viewer; checked at every sign-in'),
            viewerGroups: z
              .array(z.string())
              .default([])
              .describe('With adminGroups, the only groups allowed in. Both empty: anyone the provider signs in'),
          })
          .strict()
          .prefault({}),
      })
      .strict()
      .prefault({}),
    history: z
      .object({
        raw: duration.default('2d'),
        medium: duration.default('90d'),
        long: duration.default('365d'),
        postgresUnloggedRaw: z.boolean().default(true),
      })
      .strict()
      .prefault({}),
    polling: z
      .object({ tiles: duration.default('15s'), integrationHistory: duration.default('60s') })
      .strict()
      .prefault({}),
    plugins: z.array(z.string()).default([]),
    discovery: z
      .boolean()
      .default(true)
      .describe('Containers with portalgoo.* labels add their own tiles (Docker discovery). Turn off to use only YAML'),
    statusPage: z
      .object({
        enabled: z.boolean().default(false).describe('Serve a status page at /status'),
        public: z
          .boolean()
          .default(false)
          .describe('Anyone may open it without signing in. It shows names and states only, never numbers or addresses'),
        title: z.string().optional().describe('Defaults to the dashboard title plus "status"'),
        description: z.string().optional(),
        services: z
          .array(z.string())
          .default([])
          .describe('Integration ids to show, in this order. Their status is recorded each minute while listed'),
        hosts: z.array(z.string()).default([]).describe('Host ids to show, in this order'),
        days: z.number().int().min(7).max(365).default(90).describe('Days of history in the bars'),
      })
      .strict()
      .prefault({}),
  })
  .strict()

// ---------------------------------------------------------------------------------------------- hosts.yaml

const link = z.object({ label: z.string().min(1), url: z.string().url() }).strict()

export const host = z
  .object({
    id: slug,
    name: z.string().min(1),
    role: z.string().optional(),
    icon: z.string().optional(),
    agent: z.boolean().default(true),
    ping: z.string().optional().describe('Address to ping when the host has no agent'),
    gauges: z.array(z.string()).max(4, 'A host shows up to four gauges').optional(),
    discovery: z.boolean().optional().describe("Turn off Docker discovery for this host's containers"),
    wol: z
      .object({
        mac: z
          .string()
          .regex(/^([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$/, 'A MAC address like aa:bb:cc:dd:ee:ff')
          .optional()
          .describe("Default: the first interface the agent reported"),
        broadcast: z.string().default('255.255.255.255').describe('Where the magic packet goes: the LAN broadcast address'),
        port: z.number().int().min(1).max(65535).default(9),
      })
      .strict()
      .optional()
      .describe('Wake-on-LAN: admins get a Wake button on the machine view'),
    links: z.array(link).default([]),
    schedule: z
      .object({
        asleep: z.array(timeRange).optional().describe('Times the host is off on purpose, in the server time zone'),
        sleepsOnIdle: z.boolean().optional().describe('Any silence means asleep, not down'),
      })
      .strict()
      .optional(),
  })
  .strict()

export const hostsFile = z.object({ hosts: z.array(host).default([]) }).strict()

// ---------------------------------------------------------------------------------------------- integrations.yaml

/** Common keys (COMMON_KEYS in integration.ts); each integration type checks its own options with its registry. */
export const integrationInstance = z.looseObject({
  id: slug,
  type: z.string().min(1),
  host: z.string().optional().describe('The host this runs on (an id from hosts.yaml)'),
  name: z.string().min(1).optional().describe("Display name; defaults to the integration's name"),
  history: z.array(z.string()).optional().describe('History to keep for this instance; default: all it offers'),
})

export const integrationsFile = z.object({ integrations: z.array(integrationInstance).default([]) }).strict()

// ---------------------------------------------------------------------------------------------- dashboard.yaml

const check = z
  .object({ http: z.string().url().optional(), tcp: z.string().optional(), ping: z.string().optional() })
  .strict()
  .refine((c) => [c.http, c.tcp, c.ping].filter(Boolean).length === 1, 'Give exactly one of http, tcp or ping')

export const tile = z
  .object({
    integration: z.string().optional(),
    name: z.string().optional(),
    href: z.string().url().optional(),
    icon: z.string().optional(),
    description: z.string().optional(),
    fields: z.array(z.string()).max(4, 'A tile shows up to four numbers').optional(),
    span: z.number().int('Use a whole number').min(1, 'A tile spans 1 to 8 columns').max(8, 'A tile spans 1 to 8 columns').optional().describe('Columns wide; capped at maxColumns'),
    order: z.number().int('Use a whole number').optional(),
    check: check.optional(),
  })
  .strict()
  .refine((t) => t.integration || t.name, 'A tile needs an integration or a name')

export const group = z
  .object({
    name: z.string().min(1),
    icon: z.string().optional(),
    order: z.number().int('Use a whole number').optional(),
    collapsed: z.boolean().optional(),
    tiles: z.array(tile).default([]),
  })
  .strict()

export const widget = z.looseObject({ type: z.string().min(1) })

export const dashboardFile = z
  .object({
    widgets: z.array(widget).default([]),
    groups: z.array(group).default([]),
    footer: z.array(link).max(12, 'Up to 12 footer links').default([]).describe('Links shown under the groups'),
  })
  .strict()

// ---------------------------------------------------------------------------------------------- alerts.yaml

const id = slug
const channelBase = { id, name: z.string().optional() }

export const alertChannel = z.discriminatedUnion('type', [
  z
    .object({
      ...channelBase,
      type: z.literal('ntfy'),
      url: z.string().url().default('https://ntfy.sh').describe('The ntfy server'),
      topic: z.string().min(1),
      token: secretRef.optional().describe('Access token, for a protected topic'),
    })
    .strict(),
  z
    .object({
      ...channelBase,
      type: z.literal('email'),
      host: z.string().min(1).describe('SMTP server'),
      port: z.number().int().min(1).max(65535).default(587),
      secure: z.boolean().default(false).describe('TLS from the start (port 465); otherwise STARTTLS when offered'),
      username: z.string().optional(),
      password: secretRef.optional(),
      from: z.string().min(3),
      to: z.array(z.string().min(3)).min(1),
    })
    .strict(),
  z
    .object({
      ...channelBase,
      type: z.literal('webhook'),
      url: z.string().url(),
      token: secretRef.optional().describe('Sent as Authorization: Bearer <token>'),
    })
    .strict(),
  z
    .object({
      ...channelBase,
      type: z.literal('discord'),
      url: secretRef.describe("The channel's webhook URL, kept as a secret (it's all anyone needs to post)"),
    })
    .strict(),
])

const ruleBase = {
  id,
  name: z.string().min(1),
  for: duration.optional().describe('How long it must last before an alert. Default: 5m for metrics and hosts, 0s otherwise'),
  notify: z.array(z.string()).optional().describe('Channel ids. Default: every channel'),
  urgent: z.boolean().default(false).describe('Sent during quiet hours too'),
  repeat: duration.optional().describe('Remind this often while it lasts. Default: alerts.yaml repeat, or never'),
}

export const ALERT_METRICS = ['cpu', 'ram', 'disk', 'temp', 'gpu', 'load', 'battery', 'swap'] as const

export const alertRule = z.union([
  z
    .object({
      ...ruleBase,
      metric: z
        .string()
        .min(1)
        .describe('cpu, ram, disk, temp, gpu, load, battery, swap, or a metric key (custom.ups.charge; * matches a part)'),
      above: z.number().optional(),
      below: z.number().optional(),
      hosts: z.array(z.string()).optional().describe('Default: every host'),
    })
    .strict()
    .refine((r) => (r.above === undefined) !== (r.below === undefined), 'Give exactly one of above or below'),
  z
    .object({
      ...ruleBase,
      host: z.enum(['silent', 'needs-a-look', 'not-up']).describe('silent: not responding; not-up: either'),
      hosts: z.array(z.string()).optional().describe('Default: every host'),
    })
    .strict(),
  z
    .object({
      ...ruleBase,
      health: z.string().min(1).describe('A health card by kind (backups, power, mounts, services) or title'),
      level: z.enum(['down', 'degraded']).default('down').describe('degraded: yellow counts too'),
    })
    .strict(),
  z
    .object({
      ...ruleBase,
      service: z.enum(['down', 'degraded']).describe('degraded: "needs a look" counts too'),
      instances: z.array(z.string()).optional().describe('Integration ids. Default: every instance'),
    })
    .strict(),
])

export const alertsFile = z
  .object({
    channels: z.array(alertChannel).default([]),
    rules: z.array(alertRule).default([]),
    quietHours: timeRange.optional().describe('Non-urgent alerts wait until this ends, server time zone: 23:00-07:00'),
    repeat: duration.optional().describe('Default reminder interval for every rule'),
  })
  .strict()

export type AlertChannel = z.infer<typeof alertChannel>
export type AlertRule = z.infer<typeof alertRule>
export type AlertsConfig = z.infer<typeof alertsFile>

// ---------------------------------------------------------------------------------------------- all files

export const FILES = {
  portalgoo: portalgooFile,
  hosts: hostsFile,
  integrations: integrationsFile,
  dashboard: dashboardFile,
  alerts: alertsFile,
} as const

export type FileName = keyof typeof FILES
export const FILE_NAMES = Object.keys(FILES) as FileName[]

export type PortalgooSettings = z.infer<typeof portalgooFile>
export type Host = z.infer<typeof host>
export type IntegrationInstance = z.infer<typeof integrationInstance>
export type Tile = z.infer<typeof tile>
export type Group = z.infer<typeof group>
export type Widget = z.infer<typeof widget>

export interface PortalgooConfig {
  settings: PortalgooSettings
  hosts: Host[]
  integrations: IntegrationInstance[]
  dashboard: z.infer<typeof dashboardFile>
  /** alerts.yaml; absent only in configs built by hand (tests). */
  alerts?: AlertsConfig
}

/** Plain-words messages for Zod's generic issues, passed to each parse (not set globally). */
export const configErrors = (iss: { code?: string; expected?: unknown; input?: unknown; keys?: string[] }) => {
  if (iss.code === 'unrecognized_keys')
    return `Unknown setting${iss.keys!.length > 1 ? 's' : ''} ${iss.keys!.map((k) => `"${k}"`).join(', ')}. Check the spelling.`
  if (iss.code === 'invalid_type') {
    if (iss.input === undefined) return 'This is required.'
    const what = { string: 'text', number: 'a number', boolean: 'true or false', array: 'a list', object: 'a set of settings' } as Record<string, string>
    return `Expected ${what[String(iss.expected)] ?? String(iss.expected)}.`
  }
  return undefined
}
