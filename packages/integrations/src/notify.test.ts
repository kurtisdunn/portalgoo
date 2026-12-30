import { describe, expect, it } from 'vitest'
import { send, testMessage, channelsFor } from './notify'
import type { AlertChannel } from '@portalgoo/core/config'

const secrets: Record<string, string> = { ntfy_token: 'tk', discord_hook: 'https://discord.example/api/webhooks/1/abc' }
const secret = async (n: string) => secrets[n] ?? null
const m = testMessage('Portalgoo')

function recorder(status = 200) {
  const calls: { url: string; init: RequestInit }[] = []
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return new Response(status === 200 ? 'ok' : 'nope', { status })
  }) as unknown as typeof fetch
  return { calls, f }
}

describe('send', () => {
  it('posts to ntfy with a title, priority and token', async () => {
    const { calls, f } = recorder()
    const r = await send({ id: 'p', type: 'ntfy', url: 'https://ntfy.example/', topic: 'home lab', token: { secret: 'ntfy_token' } }, m, { secret, fetch: f })
    expect(r).toEqual({ ok: true })
    expect(calls[0]!.url).toBe('https://ntfy.example/home%20lab')
    expect(calls[0]!.init.headers).toMatchObject({ Title: 'Test from Portalgoo', Priority: 'high', Authorization: 'Bearer tk' })
    expect(calls[0]!.init.body).toBe(m.body)
  })

  it('posts Discord content with mentions off, from the secret URL', async () => {
    const { calls, f } = recorder()
    await send({ id: 'd', type: 'discord', url: { secret: 'discord_hook' } }, m, { secret, fetch: f })
    expect(calls[0]!.url).toBe(secrets.discord_hook)
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ content: `**${m.title}**\n${m.body}`, allowed_mentions: { parse: [] } })
  })

  it('posts the notice as JSON to a webhook', async () => {
    const { calls, f } = recorder()
    await send({ id: 'w', type: 'webhook', url: 'https://hooks.example/x' }, m, { secret, fetch: f })
    expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({ state: 'firing', rule: 'test', subject: 'Portalgoo' })
  })

  it('says what went wrong in words, never throwing', async () => {
    const { f } = recorder(403)
    expect(await send({ id: 'w', type: 'webhook', url: 'https://hooks.example/x' }, m, { secret, fetch: f })).toEqual({
      ok: false,
      error: 'The webhook answered HTTP 403: nope',
    })
    expect(await send({ id: 'd', type: 'discord', url: { secret: 'missing' } }, m, { secret, fetch: f })).toEqual({
      ok: false,
      error: 'The secret "missing" for Discord channel "d" isn\'t set. Add it in Settings > Keys and passwords.',
    })
  })

  it('sends mail through SMTP with the resolved password', async () => {
    const sent: unknown[] = []
    let opts: Record<string, unknown> = {}
    const channel: AlertChannel = {
      id: 'mail',
      type: 'email',
      host: 'smtp.example.home',
      port: 587,
      secure: false,
      username: 'portalgoo',
      password: { secret: 'ntfy_token' },
      from: 'portalgoo@example.home',
      to: ['me@example.home'],
    }
    const r = await send(channel, m, {
      secret,
      mailer: (o) => {
        opts = o as Record<string, unknown>
        return { sendMail: async (x: unknown) => (sent.push(x), {}) } as never
      },
    })
    expect(r).toEqual({ ok: true })
    expect(opts).toMatchObject({ host: 'smtp.example.home', port: 587, requireTLS: true, auth: { user: 'portalgoo', pass: 'tk' } })
    expect(sent).toEqual([{ from: 'portalgoo@example.home', to: ['me@example.home'], subject: m.title, text: m.body }])
  })

  it('picks the named channels, or all', () => {
    const all: AlertChannel[] = [
      { id: 'a', type: 'webhook', url: 'https://a.example' },
      { id: 'b', type: 'webhook', url: 'https://b.example' },
    ]
    expect(channelsFor(all, []).map((c) => c.id)).toEqual(['a', 'b'])
    expect(channelsFor(all, ['b']).map((c) => c.id)).toEqual(['b'])
  })
})
