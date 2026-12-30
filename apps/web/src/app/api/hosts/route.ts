import { apiGate, hostViews } from '@/lib/server/hosts'

/** All hosts from hosts.yaml with their snapshot and state (SPEC.md "API"). Viewer. */
export async function GET() {
  const { rt, denied } = await apiGate()
  if (denied) return denied
  return Response.json(await hostViews(rt), { headers: { 'Cache-Control': 'private, no-store' } })
}
