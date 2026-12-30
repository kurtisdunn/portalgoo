import type { WidgetApi } from './plugin'

/**
 * The API door for widgets in the browser (SPEC.md "Plugins"): JSON from Portalgoo's own `/api` routes, with the
 * signed-in user's session. Paths are relative to /api: `widgetApi.getJson('widgets/0')`.
 */
export const widgetApi: WidgetApi = {
  async getJson<T>(path: string, init?: { signal?: AbortSignal }): Promise<T> {
    const clean = path.replace(/^\/+/, '').replace(/^api\//, '')
    if (clean.includes('..') || /^[a-z]+:/i.test(clean)) throw new Error(`Not an API path: ${path}`)
    const r = await fetch(`/api/${clean}`, {
      signal: init?.signal,
      credentials: 'same-origin',
      headers: { 'cache-control': 'no-store' },
    })
    if (!r.ok) throw new Error(`Portalgoo answered ${r.status} for /api/${clean}`)
    return (await r.json()) as T
  },
}
