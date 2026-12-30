import { MAX_BODY_BYTES } from '@portalgoo/core/agent-protocol'

/**
 * Reads an agent request body: gzip or plain, at most `MAX_BODY_BYTES` after decompression (SPEC.md "Protocol").
 * Stops reading as soon as the limit is passed, so a gzip bomb costs at most a megabyte of memory.
 */
export async function readAgentBody(
  req: Request,
  limit = MAX_BODY_BYTES,
): Promise<{ ok: true; value: unknown } | { ok: false; status: 400 | 413 | 415; error: string }> {
  const encoding = (req.headers.get('content-encoding') ?? 'identity').toLowerCase()
  if (encoding !== 'gzip' && encoding !== 'identity')
    return { ok: false, status: 415, error: `Content-Encoding ${encoding} isn't supported; use gzip.` }
  const declared = Number(req.headers.get('content-length') ?? NaN)
  if (Number.isFinite(declared) && declared > limit)
    return { ok: false, status: 413, error: `The body is over ${limit} bytes.` }
  if (!req.body) return { ok: false, status: 400, error: 'The body is empty.' }
  let stream: ReadableStream<Uint8Array> = req.body
  if (encoding === 'gzip') stream = stream.pipeThrough(new DecompressionStream('gzip') as never)
  const reader = stream.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) {
        await reader.cancel().catch(() => {})
        return { ok: false, status: 413, error: `The body is over ${limit} bytes after decompression.` }
      }
      parts.push(value)
    }
  } catch {
    return { ok: false, status: 400, error: 'The body is not valid gzip.' }
  }
  try {
    return { ok: true, value: JSON.parse(Buffer.concat(parts).toString('utf8')) }
  } catch {
    return { ok: false, status: 400, error: 'The body is not valid JSON.' }
  }
}

/** The bearer token from an Authorization header, or null. */
export function bearerToken(header: string | null): string | null {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header ?? '')
  return m ? m[1]! : null
}
