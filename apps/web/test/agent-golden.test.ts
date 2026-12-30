import { parseIngest } from '@portalgoo/core/agent-protocol'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/** The Go agent's encoder writes agent/testdata/request.golden.json (go test ./internal/protocol -update). */
describe('Go agent request', () => {
  it('passes the server schema', () => {
    const body = JSON.parse(readFileSync(join(__dirname, '../../../agent/testdata/request.golden.json'), 'utf8'))
    const r = parseIngest(body)
    expect(r.ok ? [] : r.problems).toEqual([])
  })
})
