'use client'

import { useQuery } from '@tanstack/react-query'
import { fetchTile, throughputOf, TileFetchError, type TileData } from '@/lib/tiles'

/** Tiles showing a live throughput panel (UniFi) refresh every 10 s while visible (SPEC.md, v1 integrations). */
export const THROUGHPUT_MS = 10_000

/**
 * One tile's live data. Polls every `intervalMs` while the tab is visible; TanStack Query stops the interval when the
 * document is hidden (refetchIntervalInBackground is off) and refetches straight away when it comes back
 * (refetchOnWindowFocus, which listens for visibilitychange).
 */
export function useTile(id: string, intervalMs: number, initialData?: TileData) {
  return useQuery<TileData, Error>({
    queryKey: ['tile', id],
    queryFn: ({ signal }) => fetchTile(id, signal),
    initialData,
    initialDataUpdatedAt: initialData?.fetchedAt,
    refetchInterval: (query) => (throughputOf(query.state.data) ? Math.min(intervalMs, THROUGHPUT_MS) : intervalMs),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    staleTime: Math.min(5_000, intervalMs),
    retry: (count, err) => !(err instanceof TileFetchError && err.status === 404) && count < 2,
  })
}
