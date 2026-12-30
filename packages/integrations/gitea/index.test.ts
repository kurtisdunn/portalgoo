import { createTestCtx } from '@portalgoo/core/testing'
import { describe, expect, it } from 'vitest'
import { json, routes, standardCases } from '../src/testing'
import gitea from './index'
import issues from './fixtures/issues-search.json'
import notifications from './fixtures/notifications.json'
import repos from './fixtures/repos-search.json'
import user from './fixtures/user.json'
import version from './fixtures/version.json'

const options = { url: 'https://git.example.home' }
const counted = (body: unknown, n: number) => () => json(body, { headers: { 'x-total-count': String(n) } })

describe('gitea', () => {
  it('reads totals from X-Total-Count, one item per call', async () => {
    const seen: string[] = []
    const fetch = routes({
      '/api/v1/notifications': counted(notifications, 3),
      '/api/v1/repos/issues/search': (req: Request) => {
        const q = new URL(req.url).searchParams
        seen.push(`${q.get('type')} ${q.get('limit')} ${req.headers.get('authorization')}`)
        return json(issues, { headers: { 'x-total-count': q.get('type') === 'pulls' ? '2' : '7' } })
      },
      '/api/v1/repos/search': counted(repos, 14),
    })
    const s = await gitea.fetchStats(createTestCtx(gitea, { options, fetch, secrets: { token: 'tok' } }))
    expect(s).toEqual({ status: 'up', fields: { notifications: 3, issues: 7, pulls: 2, repositories: 14 } })
    expect(seen.sort()).toEqual(['issues 1 token tok', 'pulls 1 token tok'])
  })

  it('says when the total is missing', async () => {
    const fetch = routes({
      '/api/v1/notifications': notifications,
      '/api/v1/repos/issues/search': issues,
      '/api/v1/repos/search': repos,
    })
    await expect(gitea.fetchStats(createTestCtx(gitea, { options, fetch }))).rejects.toThrow(/without a total count/)
  })

  it('tests the version and the token', async () => {
    const fetch = routes({ '/api/v1/version': version, '/api/v1/user': user })
    expect(await gitea.test(createTestCtx(gitea, { options, fetch }))).toEqual({
      ok: true,
      message: 'Connected to Gitea 1.24.6 as admin',
      version: '1.24.6',
    })
  })

  standardCases(gitea, { options, authWords: /Gitea refused the token \(HTTP 401/ })
})
