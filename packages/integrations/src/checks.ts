/**
 * Plain checks for tiles without an integration (SPEC.md "Status from integrations"): an HTTP address, a TCP port,
 * or a ping. Each answers up or down with a reason fit for a tooltip, and never throws.
 */
import { createSafeFetch, displayUrl, errorMessage } from '@portalgoo/core/integration'
import { spawn } from 'node:child_process'
import { Socket } from 'node:net'

export interface CheckSpec {
  http?: string
  tcp?: string
  ping?: string
}

export interface CheckResult {
  status: 'up' | 'down' | 'unknown'
  detail?: string
}

export interface CheckOptions {
  timeoutMs?: number
  signal?: AbortSignal
  /** Underlying fetch (tests). */
  fetch?: typeof fetch
  /** Runs ping (tests). Resolves with the exit code, or rejects when ping can't start. */
  runPing?: (host: string, timeoutS: number) => Promise<number>
}

export const CHECK_TIMEOUT_MS = 5_000

/** Which kind of check and its target, for logs and cache keys: "http https://docs.example.home". */
export const describeCheck = (c: CheckSpec) =>
  c.http ? `http ${displayUrl(c.http)}` : c.tcp ? `tcp ${c.tcp}` : c.ping ? `ping ${c.ping}` : 'none'

export async function runCheck(c: CheckSpec, opts: CheckOptions = {}): Promise<CheckResult> {
  try {
    if (c.http) return await httpCheck(c.http, opts)
    if (c.tcp) return await tcpCheck(c.tcp, opts)
    if (c.ping) return await pingCheck(c.ping, opts)
    return { status: 'unknown', detail: 'No check set' }
  } catch (e) {
    return { status: 'down', detail: errorMessage(e) }
  }
}

/**
 * Up for any answer below 400, and for 401 and 403 (the app is there, it just wants a login). Same-host redirects
 * are followed, as the safe fetch does; a redirect to another host (an SSO login page) counts as up.
 */
export async function httpCheck(url: string, opts: CheckOptions = {}): Promise<CheckResult> {
  const f = createSafeFetch({ timeoutMs: opts.timeoutMs ?? CHECK_TIMEOUT_MS, signal: opts.signal, fetch: opts.fetch })
  // Read at most 64 kB: only the status matters.
  const res = await f(url, { maxBytes: 64_000 }).catch((e) => {
    const err = e as { kind?: string; status?: number }
    // A big page still has a status: judge by it.
    if (err.kind === 'too-large') return { status: err.status ?? 200, url }
    // A redirect to another host (a login page behind SSO) is an answer: the app is there.
    if (err.kind === 'redirect') return { status: err.status ?? 302, url }
    throw e
  })
  if (res.status < 400 || res.status === 401 || res.status === 403) return { status: 'up' }
  return { status: 'down', detail: `HTTP ${res.status} from ${displayUrl(url)}` }
}

/** "host:port", "[::1]:22". */
export function parseHostPort(target: string): { host: string; port: number } {
  const m = /^\[?([^\]]+?)\]?:(\d{1,5})$/.exec(target.trim())
  const port = m ? Number(m[2]) : NaN
  if (!m || !(port > 0 && port < 65536)) throw new Error(`"${target}" isn't host:port, like nas.example.home:22`)
  return { host: m[1]!, port }
}

export function tcpCheck(target: string, opts: CheckOptions = {}): Promise<CheckResult> {
  const { host, port } = parseHostPort(target)
  const timeoutMs = opts.timeoutMs ?? CHECK_TIMEOUT_MS
  return new Promise((resolve) => {
    const s = new Socket()
    const done = (r: CheckResult) => {
      s.destroy()
      resolve(r)
    }
    s.setTimeout(timeoutMs, () =>
      done({ status: 'down', detail: `No answer from ${target} after ${timeoutMs / 1000} s` }),
    )
    s.once('connect', () => done({ status: 'up' }))
    s.once('error', (e: NodeJS.ErrnoException) =>
      done({
        status: 'down',
        detail:
          e.code === 'ECONNREFUSED'
            ? `${target} refused the connection`
            : `Couldn't reach ${target} (${e.code ?? e.message})`,
      }),
    )
    opts.signal?.addEventListener('abort', () => done({ status: 'down', detail: `Check of ${target} was cancelled` }), {
      once: true,
    })
    s.connect(port, host)
  })
}

const HOST = /^[a-zA-Z0-9.:_-]+$/

/** One echo request through the system's ping (ICMP needs privileges Node doesn't have). */
export async function pingCheck(host: string, opts: CheckOptions = {}): Promise<CheckResult> {
  if (!HOST.test(host) || host.startsWith('-'))
    return { status: 'unknown', detail: `"${host}" isn't a host name or address` }
  const timeoutS = Math.max(1, Math.round((opts.timeoutMs ?? CHECK_TIMEOUT_MS) / 1000))
  let code: number
  try {
    code = await (opts.runPing ?? systemPing)(host, timeoutS)
  } catch (e) {
    return { status: 'unknown', detail: `Couldn't run ping (${errorMessage(e)}). Is ping installed?` }
  }
  return code === 0 ? { status: 'up' } : { status: 'down', detail: `No ping reply from ${host} within ${timeoutS} s` }
}

function systemPing(host: string, timeoutS: number): Promise<number> {
  // macOS takes a total timeout with -t; Linux (iputils and busybox) a deadline with -w.
  const args =
    process.platform === 'darwin'
      ? ['-c', '1', '-t', String(timeoutS), host]
      : ['-c', '1', '-w', String(timeoutS), host]
  // macOS ping is IPv4 only; IPv6 needs ping6 (which takes no -t, so it gets -i-free defaults and the caller's abort).
  const v6mac = process.platform === 'darwin' && host.includes(':')
  return new Promise((resolve, reject) => {
    const p = spawn(v6mac ? 'ping6' : 'ping', v6mac ? ['-c', '1', host] : args, { stdio: 'ignore' })
    if (v6mac) setTimeout(() => p.kill(), timeoutS * 1000).unref()
    p.once('error', reject)
    p.once('exit', (code) => resolve(code ?? 1))
  })
}
