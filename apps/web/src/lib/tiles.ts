/**
 * The tile API as the browser sees it (`GET /api/tiles/:id`, agreed with the integrations agent). `:id` is
 * `<group index>.<tile index>` from dashboard.yaml.
 */

/** The response shape, owned by the tile service (`packages/integrations/src/tiles.ts`). Types only. */
export type { TileField, TileResponse as TileData } from '@portalgoo/integrations/tiles'
import type { TileResponse as TileData } from '@portalgoo/integrations/tiles'

export const tileUrl = (id: string) => `/api/tiles/${encodeURIComponent(id)}`

export class TileFetchError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

export async function fetchTile(id: string, signal?: AbortSignal): Promise<TileData> {
  const res = await fetch(tileUrl(id), { signal, headers: { accept: 'application/json' }, cache: 'no-store' })
  if (res.status === 404) throw new TileFetchError("This tile isn't in dashboard.yaml any more. Reload the page.", 404)
  if (res.status === 401 || res.status === 403)
    throw new TileFetchError('Your session ended. Sign in again to see live numbers.', res.status)
  if (!res.ok) throw new TileFetchError(`Portalgoo answered ${res.status} for this tile. It will try again.`, res.status)
  return (await res.json()) as TileData
}

/** "212 GB" -> ["212", "GB"], "14%" -> ["14", "%"], "5 min ago" -> ["5", "min ago"], "–" -> ["–", ""]. */
export function splitDisplay(display: string): [string, string] {
  const m = /^([-+−]?[\d.,\s]*\d)\s*(.*)$/.exec(display)
  return m ? [m[1]!, m[2]!] : [display, '']
}

export interface Throughput {
  wanDown: number | null
  wanUp: number | null
  lanDown: number | null
  lanUp: number | null
  latency?: number | null
}

/** The throughput panel's numbers (bits/s), when the tile's integration turned the panel on (`data.throughputPanel`). */
export function throughputOf(data: TileData | undefined): Throughput | null {
  const d = data?.data as { throughputPanel?: unknown; throughput?: Partial<Throughput> } | undefined
  if (!d || d.throughputPanel !== true || !d.throughput || typeof d.throughput !== 'object') return null
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const t = d.throughput
  return { wanDown: num(t.wanDown), wanUp: num(t.wanUp), lanDown: num(t.lanDown), lanUp: num(t.lanUp), latency: num(t.latency) }
}
