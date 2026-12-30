/**
 * Alert channels (SPEC.md "Alerts"): ntfy, email (SMTP), a webhook (JSON) and Discord. Used by the worker for alerts
 * and by Settings > Alerts for Send test. Each send has a 10 s limit and answers in plain words; secrets are resolved
 * by the caller and never appear in a result.
 */
import type { AlertChannel, SecretRef } from '@portalgoo/core/config'
import type { Message } from '@portalgoo/core/alerts'
import nodemailer, { type TransportOptions, type Transporter } from 'nodemailer'

export type SendResult = { ok: true } | { ok: false; error: string }

export interface NotifyDeps {
  secret: (name: string) => Promise<string | null>
  fetch?: typeof fetch
  /** SMTP transport factory (tests). */
  mailer?: (opts: TransportOptions & Record<string, unknown>) => Pick<Transporter, 'sendMail'>
}

const TIMEOUT_MS = 10_000

async function need(deps: NotifyDeps, ref: SecretRef | undefined, what: string): Promise<string | undefined> {
  if (!ref) return undefined
  const v = await deps.secret(ref.secret)
  if (v == null) throw new Error(`The secret "${ref.secret}" for ${what} isn't set. Add it in Settings > Keys and passwords.`)
  return v
}

async function post(deps: NotifyDeps, url: string, init: RequestInit, what: string): Promise<void> {
  const f = deps.fetch ?? fetch
  let res: Response
  try {
    res = await f(url, { ...init, method: 'POST', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (e) {
    const err = e as Error
    throw new Error(
      err.name === 'TimeoutError' ? `${what} didn't answer within 10 s.` : `Couldn't reach ${what}: ${err.message}`,
    )
  }
  if (!res.ok) {
    const body = (await res.text().catch(() => '')).slice(0, 200).replace(/\s+/g, ' ').trim()
    throw new Error(`${what} answered HTTP ${res.status}${body ? `: ${body}` : ''}`)
  }
}

/** Header values must be Latin-1; ntfy reads UTF-8 titles when they're RFC 2047 encoded. */
const headerSafe = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`)

export async function send(channel: AlertChannel, m: Message, deps: NotifyDeps): Promise<SendResult> {
  try {
    switch (channel.type) {
      case 'ntfy': {
        const token = await need(deps, channel.token, `ntfy channel "${channel.id}"`)
        await post(
          deps,
          `${channel.url.replace(/\/+$/, '')}/${encodeURIComponent(channel.topic)}`,
          {
            headers: {
              Title: headerSafe(m.title),
              Priority: m.urgent ? 'urgent' : m.notice.kind === 'cleared' ? 'low' : 'high',
              Tags: m.notice.kind === 'cleared' ? 'white_check_mark' : 'warning',
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            body: m.body,
          },
          'ntfy',
        )
        return { ok: true }
      }
      case 'discord': {
        const url = (await need(deps, channel.url, `Discord channel "${channel.id}"`))!
        await post(
          deps,
          url,
          {
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ content: `**${m.title}**\n${m.body}`.slice(0, 2000), allowed_mentions: { parse: [] } }),
          },
          'Discord',
        )
        return { ok: true }
      }
      case 'webhook': {
        const token = await need(deps, channel.token, `webhook "${channel.id}"`)
        const n = m.notice
        await post(
          deps,
          channel.url,
          {
            headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
            body: JSON.stringify({
              title: m.title,
              body: m.body,
              state: n.kind,
              rule: n.ruleId,
              ruleName: n.ruleName,
              subject: n.subject,
              words: n.words,
              urgent: n.urgent,
              lastedSeconds: n.lasted,
            }),
          },
          'The webhook',
        )
        return { ok: true }
      }
      case 'email': {
        const password = await need(deps, channel.password, `email channel "${channel.id}"`)
        const options = {
          host: channel.host,
          port: channel.port,
          secure: channel.secure,
          requireTLS: !channel.secure && channel.port === 587,
          connectionTimeout: TIMEOUT_MS,
          greetingTimeout: TIMEOUT_MS,
          socketTimeout: TIMEOUT_MS,
          ...(channel.username ? { auth: { user: channel.username, pass: password ?? '' } } : {}),
        }
        const transport = deps.mailer ? deps.mailer(options as never) : nodemailer.createTransport(options)
        try {
          await transport.sendMail({ from: channel.from, to: channel.to, subject: m.title, text: m.body })
        } catch (e) {
          throw new Error(`The mail server ${channel.host}:${channel.port} refused it: ${(e as Error).message}`)
        }
        return { ok: true }
      }
    }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

/** The channels a notice goes to: those named, or every channel. */
export const channelsFor = (all: AlertChannel[], notify: string[]) =>
  notify.length ? all.filter((c) => notify.includes(c.id)) : all

/** A message for Send test. */
export function testMessage(site: string): Message {
  return {
    title: `Test from ${site}`,
    body: `If you can read this, ${site} can reach this channel.`,
    urgent: false,
    notice: {
      kind: 'firing',
      key: 'test',
      ruleId: 'test',
      ruleName: 'Test',
      subject: site,
      words: 'a test message',
      urgent: false,
      notify: [],
      lasted: 0,
    },
  }
}
