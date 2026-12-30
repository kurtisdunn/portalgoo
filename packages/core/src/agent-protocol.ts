/**
 * The agent protocol (SPEC.md "Protocol"): the body of `POST /api/agent/v1/ingest`, version 1.
 *
 * This is the only stable public contract in v1. The JSON Schema generated from it is committed at
 * `docs/agent-protocol.schema.json` (regenerate with `pnpm portalgoo agent-schema`) and the Go agent's encoder is
 * tested against that file. Changes must stay backwards compatible: add optional fields only. Objects accept
 * unknown keys so a newer agent can talk to an older server.
 *
 * Limits:
 * - 1 MB per request after gzip decompression (`MAX_BODY_BYTES`), checked by the route before parsing.
 * - Up to 60 batches per request: the agent's in-memory buffer (`MAX_BATCHES`).
 * - Up to 400 numeric keys per host per batch are kept (`MAX_NUMERIC_KEYS`); extras are dropped by
 *   `capCardinality` and the host gets a warning. Over `HARD_MAX_KEYS` the request is a bug and gets 422.
 */
import { z } from 'zod'

export const AGENT_PROTOCOL_VERSION = 1
export const INGEST_PATH = '/api/agent/v1/ingest'

export const MAX_BODY_BYTES = 1_000_000
export const MAX_BATCHES = 60
export const MAX_EVENTS = 20
export const MAX_RUN_LOG_LINES = 40
export const MAX_RUN_LOG_LINE = 240
export const MAX_RUN_SUMMARIES = 10
export const MAX_NUMERIC_KEYS = 400
export const HARD_MAX_KEYS = 2_000
export const MAX_STATE_KEYS = 1_000
export const MAX_KEY_LENGTH = 200
export const MAX_STATE_LENGTH = 200
/** Docker discovery (SPEC.md "Docker discovery"): labelled containers per host, labels each, characters per value. */
export const MAX_CONTAINERS = 200
export const MAX_LABELS = 32
export const MAX_LABEL_LENGTH = 256
export const LABEL_PREFIX = 'portalgoo.'
/** The prefix before the project was renamed. Agents up to 0.4.0 send it; refusing it would drop their metrics too. */
export const OLD_LABEL_PREFIX = 'hangar.'

/** Agent tokens look like `hgr_ag_` plus 32 or more URL-safe characters, so secret scanners recognise them. */
export const AGENT_TOKEN_PREFIX = 'hgr_ag_'
export const AGENT_TOKEN_PATTERN = /^hgr_ag_[A-Za-z0-9_-]{32,}$/

/**
 * Metric and state keys: dotted names starting with a lower-case letter. Disk mounts sit inside keys
 * (`disk./var/lib/pgsql.used`), so `/`, `:`, `-` and `@` are allowed after the first character.
 */
export const METRIC_KEY = new RegExp('^[a-z][A-Za-z0-9_./:@-]*$')

/** Epoch seconds, UTC. Bounds catch milliseconds sent by mistake. */
const epochSeconds = z.number().int().min(1_000_000_000).max(4_000_000_000).describe('Epoch seconds, UTC')

const short = (max: number) => z.string().min(1).max(max)

/** What an agent will do when Portalgoo asks (`actions: true` in its config). */
export const AGENT_ACTIONS = ['restart'] as const

export const agentInfo = z
  .looseObject({
    version: short(32).describe('Agent version, semver'),
    os: short(32).describe('GOOS: linux, darwin'),
    arch: short(32).describe('GOARCH: amd64, arm64, arm'),
    hostname: short(255).optional(),
    protocol: z.literal(AGENT_PROTOCOL_VERSION).optional().describe('Protocol version; 1 if missing'),
    actions: z.array(z.enum(AGENT_ACTIONS)).max(8).optional().describe('Actions this agent carries out when asked'),
  })
  .describe('Who is sending')

export const inventoryDisk = z.looseObject({
  mount: short(255),
  device: short(255).optional(),
  fs: short(32).optional(),
  total: z.number().nonnegative().optional().describe('bytes'),
})

export const inventoryInterface = z.looseObject({
  name: short(64),
  mac: short(32).optional(),
  addresses: z.array(short(64)).max(32).optional(),
  speedMbps: z.number().nonnegative().optional(),
})

export const inventoryContainer = z
  .looseObject({
    name: short(100),
    labels: z
      .record(z.string().max(64).regex(/^(portalgoo|hangar)\./), z.string().max(MAX_LABEL_LENGTH))
      .refine((l) => Object.keys(l).length <= MAX_LABELS, `At most ${MAX_LABELS} labels per container`)
      .meta({ maxProperties: MAX_LABELS }),
  })
  .describe('A container with portalgoo.* labels; only those labels are sent')

export const inventory = z
  .looseObject({
    os: short(64).optional().describe('"Rocky Linux", "macOS"'),
    osVersion: short(64).optional(),
    kernel: short(128).optional(),
    cpuModel: short(128).optional(),
    cores: z.number().int().positive().optional(),
    memTotal: z.number().nonnegative().optional().describe('bytes'),
    bootTime: epochSeconds.optional(),
    disks: z.array(inventoryDisk).max(64).optional(),
    interfaces: z.array(inventoryInterface).max(64).optional(),
    containers: z
      .array(inventoryContainer)
      .max(MAX_CONTAINERS)
      .optional()
      .describe('Containers that describe their own tiles (Docker discovery)'),
  })
  .describe('Sent at start and whenever it changes')

const metricKey = z.string().max(MAX_KEY_LENGTH).regex(METRIC_KEY, 'Keys are dotted names starting with a-z')

export const batch = z
  .looseObject({
    ts: epochSeconds
      .refine((t) => t % 60 === 0, 'ts must be the start of a minute (a multiple of 60)')
      .meta({ multipleOf: 60 })
      .describe('Start of the minute, epoch seconds, UTC'),
    metrics: z
      .record(metricKey, z.number().refine(Number.isFinite, 'Metric values must be finite numbers'))
      .refine((m) => Object.keys(m).length <= HARD_MAX_KEYS, `At most ${HARD_MAX_KEYS} metrics per batch`)
      .meta({ maxProperties: HARD_MAX_KEYS })
      .describe(`Numeric values. The first ${MAX_NUMERIC_KEYS} keys are kept; the rest are dropped with a warning`),
    states: z
      .record(metricKey, z.string().max(MAX_STATE_LENGTH))
      .refine((m) => Object.keys(m).length <= MAX_STATE_KEYS, `At most ${MAX_STATE_KEYS} states per batch`)
      .meta({ maxProperties: MAX_STATE_KEYS })
      .optional()
      .describe('String states (container.plex.state: running). Snapshot only; real changes become events'),
  })
  .describe('One minute of samples')

export const AGENT_EVENT_KINDS = ['sleeping', 'starting', 'stopping', 'action', 'run'] as const

export const actionResult = z.looseObject({
  id: short(64),
  kind: z.enum(AGENT_ACTIONS),
  target: short(128),
  ok: z.boolean(),
  message: z.string().max(300).optional(),
})

const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)

export const resticSummary = z
  .looseObject({
    snapshot: z.string().max(64).optional(),
    filesNew: count,
    filesChanged: count,
    filesUnmodified: count,
    filesProcessed: count,
    bytesProcessed: count,
    dataAdded: count.describe('Bytes of new data, before compression'),
    dataAddedPacked: count.optional().describe('Bytes stored in the repository (restic 0.17+)'),
    durationSeconds: z.number().min(0).max(1e7),
  })
  .describe("restic's backup summary (its JSON summary message)")

export const agentRun = z
  .looseObject({
    unit: short(128).describe('systemd unit, without .service'),
    result: z.string().max(64).describe("systemd's Result: success, exit-code, timeout, signal, ..."),
    start: epochSeconds.or(z.literal(0)),
    end: epochSeconds,
    exitCode: z.number().int().optional(),
    restic: z.array(resticSummary).max(MAX_RUN_SUMMARIES).optional(),
    log: z
      .array(z.string().max(MAX_RUN_LOG_LINE))
      .max(MAX_RUN_LOG_LINES)
      .optional()
      .describe("The run's last log lines, oldest first, with secret-looking values redacted"),
  })
  .describe('One finished run of a configured unit')

export const agentEvent = z.looseObject({
  kind: z
    .enum(AGENT_EVENT_KINDS)
    .describe(
      'sleeping: macOS is about to sleep; starting/stopping: the agent itself; action: how an action went; run: a configured unit finished a run',
    ),
  ts: epochSeconds,
  action: actionResult.optional().describe('With kind action'),
  run: agentRun.optional().describe('With kind run'),
})

export const ingestRequest = z
  .looseObject({
    agent: agentInfo,
    inventory: inventory.optional(),
    batches: z.array(batch).max(MAX_BATCHES).default([]),
    events: z.array(agentEvent).max(MAX_EVENTS).optional(),
  })
  .describe(`Body of POST ${INGEST_PATH}`)

export type AgentInfo = z.infer<typeof agentInfo>
export type Inventory = z.infer<typeof inventory>
export type InventoryContainer = z.infer<typeof inventoryContainer>
export type Batch = z.infer<typeof batch>
export type AgentEvent = z.infer<typeof agentEvent>
export type AgentRun = z.infer<typeof agentRun>
export type ResticSummary = z.infer<typeof resticSummary>
export type AgentAction = z.infer<typeof agentAction>
export type ActionResult = z.infer<typeof actionResult>
export type IngestRequest = z.infer<typeof ingestRequest>
/** What the agent encodes (before defaults apply). */
export type IngestRequestInput = z.input<typeof ingestRequest>

/** An action handed to the agent in the ingest response (SPEC.md "Actions"). */
export const agentAction = z.object({ id: short(64), kind: z.enum(AGENT_ACTIONS), container: short(128) })

/** `200 {"next": 60}`: seconds until the agent should send again, and any actions waiting for it. */
export const ingestResponse = z.object({
  next: z.number().int().min(10).max(3600),
  actions: z.array(agentAction).max(10).optional(),
})
export type IngestResponse = z.infer<typeof ingestResponse>

/** Body of 4xx answers, for the agent's log. */
export const ingestError = z.object({ error: z.string() })

/**
 * Validates a decoded body. Problems are plain words with paths ("batches.0.ts: ts must be the start of a minute"),
 * fit for a 422 body and the agent's log.
 */
export function parseIngest(body: unknown): { ok: true; value: IngestRequest } | { ok: false; problems: string[] } {
  const r = ingestRequest.safeParse(body)
  if (r.success) return { ok: true, value: r.data }
  return {
    ok: false,
    problems: r.error.issues.slice(0, 20).map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)),
  }
}

/**
 * Keeps the first `MAX_NUMERIC_KEYS` numeric keys of a batch, in the order the agent sent them, and reports what
 * was dropped so the host can get a warning.
 */
export function capCardinality(b: Batch, max = MAX_NUMERIC_KEYS): { batch: Batch; dropped: string[] } {
  const keys = Object.keys(b.metrics)
  if (keys.length <= max) return { batch: b, dropped: [] }
  const metrics: Record<string, number> = {}
  for (const k of keys.slice(0, max)) metrics[k] = b.metrics[k]!
  return { batch: { ...b, metrics }, dropped: keys.slice(max) }
}

/** The JSON Schema written to docs/agent-protocol.schema.json. */
export function agentProtocolJsonSchema(): Record<string, unknown> {
  return {
    ...z.toJSONSchema(ingestRequest, { io: 'input', unrepresentable: 'any' }),
    $id: 'portalgoo/agent-protocol.schema.json',
    title: `Portalgoo agent protocol v${AGENT_PROTOCOL_VERSION}: body of POST ${INGEST_PATH}`,
    $comment: 'Generated from packages/core/src/agent-protocol.ts by `pnpm portalgoo agent-schema`. Do not edit.',
  }
}

export const AGENT_SCHEMA_FILE = 'docs/agent-protocol.schema.json'

/**
 * A mount point as the agent writes it in metric keys (`disk.<key>.total`): characters outside letters, digits and
 * `_./:@-` become `_`, so "/Volumes/Decoy HDD" is "/Volumes/Decoy_HDD". Same rule as the agent's MountKey.
 */
export const mountKey = (path: string) => path.replace(/[^A-Za-z0-9_./:@-]+/g, '_').slice(0, 150)
