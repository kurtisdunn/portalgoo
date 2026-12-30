import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  AGENT_SCHEMA_FILE,
  AGENT_TOKEN_PATTERN,
  MAX_BATCHES,
  MAX_NUMERIC_KEYS,
  agentProtocolJsonSchema,
  capCardinality,
  ingestResponse,
  parseIngest,
  type IngestRequestInput,
} from '../src/agent-protocol'

const ts = 1764590400 // start of a minute

const example: IngestRequestInput = {
  agent: { version: '0.1.0', os: 'linux', arch: 'amd64' },
  batches: [
    {
      ts,
      metrics: { 'cpu.percent': 12.4, 'mem.used': 6123456789, 'net.rx_bps': 120034, 'disk./var/lib/pgsql.used': 1e10 },
      states: { 'container.plex.state': 'running', 'vm.homeassistant.state': 'running' },
    },
  ],
}

describe('ingest schema', () => {
  it('accepts the example from the spec', () => {
    const r = parseIngest(example)
    expect(r.ok).toBe(true)
  })
  it('accepts a sleeping notice with no batches', () => {
    const r = parseIngest({ agent: example.agent, events: [{ kind: 'sleeping', ts: ts + 17 }] })
    expect(r).toMatchObject({ ok: true, value: { batches: [], events: [{ kind: 'sleeping' }] } })
  })
  it('accepts unknown keys from newer agents', () => {
    expect(parseIngest({ ...example, agent: { ...example.agent, future: true }, extra: 1 }).ok).toBe(true)
  })
  it('accepts an inventory', () => {
    const r = parseIngest({
      ...example,
      inventory: {
        os: 'Rocky Linux',
        osVersion: '10.0',
        cpuModel: 'i7-8750H',
        cores: 6,
        memTotal: 16e9,
        disks: [{ mount: '/', total: 5e11 }],
        interfaces: [{ name: 'eno1', addresses: ['192.168.1.20'] }],
      },
    })
    expect(r.ok).toBe(true)
  })
  it('rejects bad input with plain paths', () => {
    const r = parseIngest({
      agent: { version: '0.1.0', os: 'linux' },
      batches: [{ ts: ts + 1, metrics: { 'cpu.percent': 'high', 'Bad Key': 1 } }],
    })
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.problems).toContain('batches.0.ts: ts must be the start of a minute (a multiple of 60)')
      expect(r.problems.some((p) => p.startsWith('agent.arch'))).toBe(true)
      expect(r.problems.some((p) => p.startsWith('batches.0.metrics'))).toBe(true)
    }
  })
  it('rejects milliseconds, too many batches and unknown events', () => {
    expect(parseIngest({ ...example, batches: [{ ts: ts * 1000, metrics: {} }] }).ok).toBe(false)
    const many = Array.from({ length: MAX_BATCHES + 1 }, (_, i) => ({ ts: ts + i * 60, metrics: {} }))
    expect(parseIngest({ ...example, batches: many }).ok).toBe(false)
    expect(parseIngest({ ...example, events: [{ kind: 'exploded', ts }] }).ok).toBe(false)
  })
  it('caps cardinality, keeping the first keys', () => {
    const metrics = Object.fromEntries(Array.from({ length: MAX_NUMERIC_KEYS + 3 }, (_, i) => [`custom.k${i}`, i]))
    const r = parseIngest({ ...example, batches: [{ ts, metrics }] })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const { batch, dropped } = capCardinality(r.value.batches[0]!)
    expect(Object.keys(batch.metrics)).toHaveLength(MAX_NUMERIC_KEYS)
    expect(dropped).toEqual(['custom.k400', 'custom.k401', 'custom.k402'])
  })
  it('checks the response and token shapes', () => {
    expect(ingestResponse.parse({ next: 60 })).toEqual({ next: 60 })
    expect(AGENT_TOKEN_PATTERN.test('hgr_ag_' + 'a'.repeat(32))).toBe(true)
    expect(AGENT_TOKEN_PATTERN.test('hgr_xx_' + 'a'.repeat(32))).toBe(false)
  })
})

describe('generated JSON Schema', () => {
  it('matches the committed docs/agent-protocol.schema.json (run `pnpm portalgoo agent-schema` after changes)', () => {
    const file = join(import.meta.dirname, '../../..', AGENT_SCHEMA_FILE)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(agentProtocolJsonSchema())
  })
  it('carries the limits the Go agent tests against', () => {
    const s = JSON.stringify(agentProtocolJsonSchema())
    expect(s).toContain('"multipleOf":60')
    expect(s).toContain('"maxProperties":2000')
    expect(s).toContain('"maxItems":60')
  })
})
