import { runtime, runtimeIfReady } from '@/lib/server/runtime'
import { sql } from 'kysely'

/** How long a check waits for a start that's still going (often a wait for the database) before saying "not yet". */
const STARTING_MS = 2000

/** For the container healthcheck: up, and the database answers. Public, says nothing else. Never hangs. */
export async function GET() {
  try {
    const rt =
      runtimeIfReady() ??
      (await Promise.race([
        runtime(),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('still starting')), STARTING_MS)),
      ]))
    await sql`select 1`.execute(rt.conn.db)
    return Response.json({ ok: true })
  } catch {
    return Response.json({ ok: false }, { status: 503 })
  }
}
