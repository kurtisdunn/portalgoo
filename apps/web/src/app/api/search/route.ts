import { answer } from '@/lib/search'
import { apiGate, jsonError } from '@/lib/server/hosts'
import { searchData } from '@/lib/server/search'

const noStore = { 'Cache-Control': 'no-store' }

/**
 * Answers for the search box (SPEC.md "Search: ask the homelab"). Viewer access, like the dashboard: it sees exactly
 * what the viewer can already see. Reads only what Portalgoo holds; it never calls an app and writes nothing.
 */
export async function GET(req: Request) {
  const { rt, denied } = await apiGate()
  if (denied) return denied
  const q = new URL(req.url).searchParams.get('q') ?? ''
  if (q.length > 200) return jsonError(400, 'That question is too long.', noStore)
  return Response.json(answer(q, await searchData(rt)), { headers: noStore })
}
