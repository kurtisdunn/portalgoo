'use client'

import { useQuery } from '@tanstack/react-query'
import type { HostsResponse } from '@/lib/server/hosts'
import type { SeriesResponse, RangeName } from '@portalgoo/ui/series'
import type { InstanceSeriesResponse } from '@/lib/server/instance-series'

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal, headers: { accept: 'application/json' }, cache: 'no-store' })
  if (res.status === 401) throw new Error('Your session ended. Sign in again to see live numbers.')
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    throw new Error(body?.error ?? `Portalgoo answered ${res.status}. It will try again.`)
  }
  return (await res.json()) as T
}

/** All hosts, polled every 30 s while the page is visible (paused when hidden, refreshed on return). */
export function useHosts(initialData?: HostsResponse) {
  return useQuery<HostsResponse, Error>({
    queryKey: ['hosts'],
    queryFn: ({ signal }) => getJson<HostsResponse>('/api/hosts', signal),
    initialData,
    initialDataUpdatedAt: initialData ? initialData.now * 1000 : undefined,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    staleTime: 10_000,
  })
}

/** History for a host. Refetches every minute for the short ranges, every 5 minutes for the long ones. */
export function useSeries(hostId: string, keys: string[], range: RangeName, enabled = true) {
  const short = range === '1h' || range === '24h'
  return useQuery<SeriesResponse, Error>({
    queryKey: ['series', hostId, range, keys.join(',')],
    queryFn: ({ signal }) =>
      getJson<SeriesResponse>(
        `/api/hosts/${encodeURIComponent(hostId)}/series?range=${range}&keys=${encodeURIComponent(keys.join(','))}`,
        signal,
      ),
    enabled: enabled && keys.length > 0,
    refetchInterval: short ? 60_000 : 300_000,
    refetchIntervalInBackground: false,
    placeholderData: (prev) => prev,
    staleTime: 30_000,
  })
}

export interface EventRow {
  id: number
  ts: number
  kind: string
  data: unknown
}

export function useEvents(hostId: string, range: RangeName) {
  return useQuery<{ events: EventRow[] }, Error>({
    queryKey: ['events', hostId, range],
    queryFn: ({ signal }) => getJson(`/api/hosts/${encodeURIComponent(hostId)}/events?range=${range}`, signal),
    refetchInterval: 120_000,
    refetchIntervalInBackground: false,
    placeholderData: (prev) => prev,
  })
}

/** A machine's finished unit runs (backups) over 30 days, newest first: `GET /api/hosts/:id/events?kind=run`. */
export function useRuns(hostId: string, enabled = true) {
  return useQuery<{ events: EventRow[] }, Error>({
    queryKey: ['runs', hostId],
    queryFn: ({ signal }) =>
      getJson(`/api/hosts/${encodeURIComponent(hostId)}/events?range=30d&kind=run&kind=unit`, signal),
    enabled,
    refetchInterval: 120_000,
    refetchIntervalInBackground: false,
    placeholderData: (prev) => prev,
  })
}

/** History for an integration instance (`GET /api/integrations/:id/series`), on the same schedule as a host's. */
export function useInstanceSeries(instanceId: string, keys: string[], range: RangeName, enabled = true) {
  const short = range === '1h' || range === '24h'
  return useQuery<InstanceSeriesResponse, Error>({
    queryKey: ['instance-series', instanceId, range, keys.join(',')],
    queryFn: ({ signal }) =>
      getJson<InstanceSeriesResponse>(
        `/api/integrations/${encodeURIComponent(instanceId)}/series?range=${range}&keys=${encodeURIComponent(keys.join(','))}`,
        signal,
      ),
    enabled: enabled && keys.length > 0,
    refetchInterval: short ? 60_000 : 300_000,
    refetchIntervalInBackground: false,
    placeholderData: (prev) => prev,
    staleTime: 30_000,
  })
}
