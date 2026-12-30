'use server'

import { alertChannel, alertRule, alertsFile, ConfigWriteError, updateConfigFile } from '@portalgoo/core/config'
import { channelsFor, send, testMessage } from '@portalgoo/integrations/notify'
import { revalidatePath } from 'next/cache'
import { isMap, isSeq } from 'yaml'
import { runtime } from '@/lib/server/runtime'
import { requireAdmin } from '@/lib/server/session'

export type TestResult = { ok: true; message: string } | { ok: false; error: string }

/** Send test: one message to one channel from alerts.yaml, through the same code the worker uses. */
export async function sendTest(channelId: string): Promise<TestResult> {
  await requireAdmin()
  const rt = await runtime()
  const config = rt.config.current.config
  const channel = config?.alerts?.channels.find((c) => c.id === channelId)
  if (!config || !channel) return { ok: false, error: `No channel "${channelId}" in alerts.yaml; reload the page.` }
  const [ch] = channelsFor([channel], [])
  const r = await send(ch!, testMessage(config.settings.title), { secret: (n) => rt.secrets.get(n) })
  rt.log.info({ channel: channelId, ok: r.ok }, 'Alert channel tested')
  return r.ok ? { ok: true, message: `Sent a test to ${channel.name ?? channel.id}.` } : { ok: false, error: r.error }
}

// ---------------------------------------------------------------------------------------------- editing alerts.yaml

export type EditResult = { ok: true; message: string } | { ok: false; error: string }

type Kind = 'rules' | 'channels'

/**
 * Adds or replaces one rule or channel in alerts.yaml (by id), or removes one, through the YAML document so
 * comments elsewhere in the file survive. Checked against the same schema the loader uses, and cross-checked
 * (channel ids a rule names must exist) before anything is written.
 */
async function writeItem(kind: Kind, item: Record<string, unknown> | null, id: string, replaceId?: string): Promise<EditResult> {
  await requireAdmin()
  const rt = await runtime()
  if (!rt.config.current.writable)
    return { ok: false, error: `The config folder (${rt.env.configDir}) is read-only; edit alerts.yaml where it comes from.` }
  const current = rt.config.current.config?.alerts ?? { channels: [], rules: [] }
  if (item) {
    const parsed = (kind === 'rules' ? alertRule : alertChannel).safeParse(item)
    if (!parsed.success)
      return { ok: false, error: parsed.error.issues.map((i) => `${i.path.join('.') || 'rule'}: ${i.message}`).slice(0, 3).join('; ') }
    // When changing an item, its old id may stay; any other match means the id is taken.
    const ids = (kind === 'rules' ? current.rules : current.channels).map((x) => x.id).filter((x) => x !== replaceId)
    if (ids.includes(id)) return { ok: false, error: `There's already a ${kind === 'rules' ? 'rule' : 'channel'} called "${id}".` }
    if (kind === 'rules') {
      const notify = (item.notify as string[] | undefined) ?? []
      const missing = notify.filter((c) => !current.channels.some((ch) => ch.id === c))
      if (missing.length) return { ok: false, error: `No channel ${missing.map((m) => `"${m}"`).join(', ')}.` }
    }
  } else if (kind === 'channels') {
    const users = current.rules.filter((r) => r.notify?.includes(id))
    if (users.length) return { ok: false, error: `Rules ${users.map((r) => `"${r.name}"`).join(', ')} send to this channel; change them first.` }
  }
  try {
    await updateConfigFile(
      rt.env.configDir,
      'alerts',
      (doc) => {
        let seq = doc.get(kind, true)
        if (!isSeq(seq)) {
          doc.set(kind, doc.createNode([]))
          seq = doc.get(kind, true)
        }
        if (!isSeq(seq)) throw new Error(`alerts.yaml has no ${kind} list`)
        const at = seq.items.findIndex((n) => isMap(n) && n.get('id') === (replaceId ?? id))
        if (!item) {
          if (at < 0) throw new Error(`No ${kind === 'rules' ? 'rule' : 'channel'} "${id}" in alerts.yaml; reload.`)
          seq.items.splice(at, 1)
          return
        }
        const node = doc.createNode(item)
        if (isMap(node))
          for (const pair of node.items) {
            const v = pair.value
            if ((isMap(v) && v.has('secret')) || isSeq(v)) (v as { flow?: boolean }).flow = true
          }
        if (at >= 0) seq.items[at] = node
        else seq.add(node)
      },
      { expectedHash: rt.config.current.files?.alerts?.hash ?? null },
    )
    await rt.config.reload()
    revalidatePath('/settings/alerts')
    rt.log.info({ [kind === 'rules' ? 'rule' : 'channel']: id }, item ? 'Alert setting saved' : 'Alert setting removed')
    return { ok: true, message: item ? 'Saved to alerts.yaml.' : 'Removed from alerts.yaml.' }
  } catch (e) {
    await rt.config.reload().catch(() => undefined)
    return { ok: false, error: e instanceof ConfigWriteError ? e.message : `Couldn't save: ${(e as Error).message}` }
  }
}

export async function saveRule(rule: Record<string, unknown>, replaceId?: string): Promise<EditResult> {
  return writeItem('rules', rule, String(rule.id ?? ''), replaceId)
}

export async function deleteRule(id: string): Promise<EditResult> {
  return writeItem('rules', null, id)
}

export async function saveChannel(channel: Record<string, unknown>, replaceId?: string): Promise<EditResult> {
  return writeItem('channels', channel, String(channel.id ?? ''), replaceId)
}

export async function deleteChannel(id: string): Promise<EditResult> {
  return writeItem('channels', null, id)
}

/** Quiet hours and the default reminder, at the top of alerts.yaml. Empty strings remove them. */
export async function saveAlertTiming(input: { quietHours: string; repeat: string }): Promise<EditResult> {
  await requireAdmin()
  const rt = await runtime()
  const q = input.quietHours.trim()
  const r = input.repeat.trim()
  const check = alertsFile.safeParse({ ...(q ? { quietHours: q } : {}), ...(r ? { repeat: r } : {}) })
  if (!check.success) return { ok: false, error: check.error.issues[0]!.message }
  try {
    await updateConfigFile(
      rt.env.configDir,
      'alerts',
      (doc) => {
        if (q) doc.set('quietHours', q)
        else doc.delete('quietHours')
        if (r) doc.set('repeat', r)
        else doc.delete('repeat')
      },
      { expectedHash: rt.config.current.files?.alerts?.hash ?? null },
    )
    await rt.config.reload()
    revalidatePath('/settings/alerts')
    return { ok: true, message: 'Saved to alerts.yaml.' }
  } catch (e) {
    return { ok: false, error: e instanceof ConfigWriteError ? e.message : `Couldn't save: ${(e as Error).message}` }
  }
}
