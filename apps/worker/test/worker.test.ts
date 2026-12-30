import { ConfigStore } from '@portalgoo/core/config'
import { createLogger } from '@portalgoo/core/log'
import { connect, migrateToLatest } from '@portalgoo/db'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Worker } from '../src/worker'

describe('worker', () => {
  it('only one worker leads, and the other takes over when it stops', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'portalgoo-worker-'))
    const url = `file:${join(dir, 'w.db')}`
    const a = connect(url),
      b = connect(url)
    await migrateToLatest(a)
    const log = createLogger('test', 'silent')
    const runs: string[] = []
    const job = (who: string) => ({ name: 'j', everySeconds: 3600, run: async () => void runs.push(who) })
    const wa = new Worker(a, new ConfigStore(dir, {}, { info() {}, warn() {} }), log, [job('a')])
    const wb = new Worker(b, new ConfigStore(dir, {}, { info() {}, warn() {} }), log, [job('b')])
    await wa.start()
    await wb.start()
    expect([wa.isLeader, wb.isLeader]).toEqual([true, false])
    await wa.stop()
    await wb.tick()
    expect(wb.isLeader).toBe(true)
    await wb.stop()
    await a.destroy()
    await b.destroy()
    await rm(dir, { recursive: true, force: true })
  })
})
