import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config/load'

describe('config.starter', () => {
  it('is the empty config a new install starts from: valid, nothing in it but the fleet row', async () => {
    const r = await loadConfig(fileURLToPath(new URL('../../../config.starter', import.meta.url)), {})
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.config.hosts).toEqual([])
    expect(r.config.integrations).toEqual([])
    expect(r.config.dashboard).toMatchObject({ widgets: [{ type: 'fleet' }], groups: [] })
  })
})
