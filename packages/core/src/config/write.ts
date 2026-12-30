import { randomBytes } from 'node:crypto'
import { access, constants, mkdir, open, readFile, rename, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { parseDocument, type Document } from 'yaml'
import { locateFiles, sha256 } from './load'
import { configErrors, FILES, type FileName } from './schema'

export class ConfigWriteError extends Error {
  constructor(
    message: string,
    readonly code: 'read-only' | 'changed' | 'invalid' | 'io',
  ) {
    super(message)
  }
}

/** Writes text to a file atomically: temp file in the same directory, fsync, rename. */
export async function atomicWrite(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const tmp = join(dirname(path), `.${path.split('/').pop()}.${randomBytes(4).toString('hex')}.tmp`)
  const handle = await open(tmp, 'w', 0o644)
  try {
    await handle.writeFile(text, 'utf8')
    await handle.sync()
  } finally {
    await handle.close()
  }
  try {
    await rename(tmp, path)
  } catch (e) {
    await unlink(tmp).catch(() => {})
    throw e
  }
}

export interface UpdateOptions {
  /** The hash the caller loaded. If the file changed since, the write is refused. Null = "the file didn't exist". */
  expectedHash: string | null | undefined
}

/**
 * Changes one config file through yaml's Document API, so comments, key order and formatting survive.
 * Validates the result before writing; an edit that would break the file is refused.
 * Returns the new hash.
 */
export async function updateConfigFile(
  dir: string,
  name: FileName,
  mutate: (doc: Document) => void,
  { expectedHash }: UpdateOptions,
): Promise<{ path: string; hash: string }> {
  const writable = await access(dir, constants.W_OK).then(() => true, () => false)
  if (!writable) throw new ConfigWriteError(`The config folder (${dir}) is read-only, so settings can't be saved here.`, 'read-only')

  const { files } = await locateFiles(dir)
  const path = files[name] ?? join(dir, `${name}.yaml`)
  const text = files[name] ? await readFile(/*turbopackIgnore: true*/ path, 'utf8') : ''
  const currentHash = files[name] ? sha256(text) : null
  if (expectedHash !== undefined && expectedHash !== currentHash)
    throw new ConfigWriteError(`${path.split('/').pop()} changed while you were editing. Reload to see the new version.`, 'changed')

  const isJson = path.endsWith('.json')
  const doc = parseDocument(text || '{}')
  if (doc.errors.length) throw new ConfigWriteError(`${path.split('/').pop()} has a syntax error; fix it by hand first.`, 'invalid')
  mutate(doc)
  const parsed = FILES[name].safeParse(doc.toJS() ?? {}, { error: configErrors })
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!
    throw new ConfigWriteError(`That change isn't valid: ${issue.path.join('.')}: ${issue.message}`, 'invalid')
  }
  const out = isJson ? JSON.stringify(doc.toJS(), null, 2) + '\n' : doc.toString({ lineWidth: 0, flowCollectionPadding: false })
  await atomicWrite(path, out)
  return { path, hash: sha256(out) }
}
