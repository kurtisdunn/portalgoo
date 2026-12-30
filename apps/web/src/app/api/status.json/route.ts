import { statusGate, statusSummary } from '@/lib/server/status'

/**
 * A summary of hosts, integrations and health cards for other tools (SPEC.md "API"). Viewer, public with publicView,
 * or `Authorization: Bearer $PORTALGOO_STATUS_TOKEN`.
 */
export async function GET(req: Request) {
  const { rt, denied } = await statusGate(req)
  if (denied) return denied
  return Response.json(await statusSummary(rt), { headers: { 'Cache-Control': 'private, no-store' } })
}
