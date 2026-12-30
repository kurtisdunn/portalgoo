/**
 * `portalgoo new-integration <type>` (SPEC.md "Adding an integration"): writes a working starting point in
 * packages/integrations/<type>/: the definition, a fixture, a test that runs fetchStats and test against it (with the
 * standard timeout, 401 and malformed cases), and a placeholder icon. It passes its own tests as written, so the
 * contributor starts from green and changes the endpoint, fields and fixture to the real app's.
 */
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Lower-case words joined by single dashes: "my-app", not "my--app", "-app" or "app-". */
const TYPE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/
/** Folders and names already used in packages/integrations, and words a type can't be. */
const RESERVED = new Set([
  'src',
  'test',
  'tests',
  'scripts',
  'health',
  'fixtures',
  'node-modules',
  'dist',
  'fake',
  'icons',
  'plugins',
])
const NAME_MAX = 60

/** Checks a type before anything is written; throws a plain-words error. */
export function checkType(type: string, taken: Iterable<string> = []): void {
  if (type.length < 2 || type.length > 40 || !TYPE.test(type))
    throw new Error(
      `"${type}" isn't a usable type. Use 2 to 40 lower-case letters and digits, in words joined by single dashes, starting with a letter (like my-app).`,
    )
  if (RESERVED.has(type)) throw new Error(`"${type}" is a reserved name. Pick another type.`)
  if ([...taken].includes(type)) throw new Error(`An integration of type "${type}" already exists. Pick another type.`)
}

/** Checks a display name: one line of printable text, at most 60 characters. */
export function checkName(name: string): string {
  const n = name.trim()
  if (!n || n.length > NAME_MAX || /[\u0000-\u001f\u007f\u2028\u2029]/.test(n))
    throw new Error(`The display name must be one line of 1 to ${NAME_MAX} characters.`)
  return n
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
const escapeXml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
/** Safe inside a /** *\/ comment. */
const commentText = (s: string) => s.replace(/\*\//g, '* /')

export interface ScaffoldResult {
  dir: string
  files: string[]
  /** What to do next, in words. */
  next: string[]
}

const camel = (t: string) => t.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase())
const title = (t: string) =>
  t
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')

export async function scaffoldIntegration(
  type: string,
  root: string,
  displayName = title(type),
  opts: { taken?: Iterable<string> } = {},
): Promise<ScaffoldResult> {
  checkType(type, opts.taken)
  const name = checkName(displayName)
  const dir = join(root, type)
  if (existsSync(dir)) throw new Error(`${dir} already exists. Pick another type or remove the folder.`)
  // A name no import in the generated files can clash with.
  const v = `${camel(type)}Integration`
  const files: Record<string, string> = {
    'index.ts': `/**
 * ${commentText(name)}. Replace this with what the integration reads and from where (link the app's API docs).
 */
import { defineIntegration, secretOption } from '@portalgoo/core/integration'
import { z } from 'zod'
import { iconPath } from '../src/icons'
import { connected, endpoint, getJson } from '../src/lib'

const APP = ${JSON.stringify(name)}

const options = z.object({
  url: z.string().url().describe(\`Address of \${APP}, like http://server.example.home:8080\`),
  apiKey: secretOption('API key'),
})

// The parts of the app's answer the integration reads. A different shape becomes a plain-words error.
const status = z.object({ version: z.string(), items: z.number(), failed: z.number() })

export default defineIntegration({
  type: ${JSON.stringify(type)},
  name: APP,
  icon: iconPath(${JSON.stringify(type)}),
  category: 'other',
  options,
  secrets: ['apiKey'],
  fields: {
    items: { label: 'Items', format: 'integer' },
    failed: { label: 'Failed', format: 'integer' },
  },
  defaultFields: ['items', 'failed'],
  history: { items: { aggregate: 'last' } },
  async test(ctx) {
    const s = await getJson(ctx, APP, endpoint(ctx.options.url, 'api/status'), status, {
      headers: { 'X-Api-Key': ctx.secrets.apiKey },
      credential: 'API key',
    })
    return connected(APP, s.version)
  },
  async fetchStats(ctx) {
    const s = await getJson(ctx, APP, endpoint(ctx.options.url, 'api/status'), status, {
      headers: { 'X-Api-Key': ctx.secrets.apiKey },
      credential: 'API key',
    })
    return {
      status: s.failed > 0 ? 'degraded' : 'up',
      fields: { items: s.items, failed: s.failed },
      ...(s.failed > 0 ? { detail: \`\${s.failed} failed\` } : {}),
    }
  },
})
`,
    'fixtures/status.json': `{ "version": "1.0.0", "items": 42, "failed": 0 }\n`,
    'index.test.ts': `import { createTestCtx } from '@portalgoo/core/testing'
import { describe, expect, it } from 'vitest'
import { routes, standardCases } from '../src/testing'
import ${v} from './index'
import status from './fixtures/status.json'

const options = { url: 'http://${type}.example.home:8080' }

describe(${JSON.stringify(type)}, () => {
  it('reads the numbers from the fixture', async () => {
    const fetch = routes({ '/api/status': status })
    expect(await ${v}.fetchStats(createTestCtx(${v}, { options, fetch }))).toEqual({
      status: 'up',
      fields: { items: 42, failed: 0 },
    })
  })

  it('tests the connection', async () => {
    const fetch = routes({ '/api/status': status })
    expect((await ${v}.test(createTestCtx(${v}, { options, fetch }))).message).toBe(${JSON.stringify(`Connected to ${name} 1.0.0`)})
  })

  standardCases(${v}, { options, authWords: new RegExp(${JSON.stringify(`${escapeRegex(name)} refused the API key`)}) })
})
`,
    'icon.svg': `<!-- Placeholder: replace with the app's mark (Simple Icons, CC0, if it has one), then run pnpm --filter @portalgoo/integrations icons -->
<svg role="img" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" fill="#808080"><title>${escapeXml(name)}</title><path d="M4 2h16a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm1 3v14h14V5H5Z"/></svg>
`,
  }
  await mkdir(join(dir, 'fixtures'), { recursive: true })
  for (const [f, text] of Object.entries(files)) await writeFile(join(dir, f), text, { flag: 'wx' })
  return {
    dir,
    files: Object.keys(files).map((f) => join(dir, f)),
    next: [
      `Register it: import ${v} from '../${type}/index' in packages/integrations/src/index.ts and add it to builtinIntegrations.`,
      'Bundle the icon: pnpm --filter @portalgoo/integrations icons',
      `Swap the endpoint, fields and fixtures/status.json for the app's real API (record or build them from its docs).`,
      `Run its tests: pnpm --filter @portalgoo/integrations exec vitest run ${type}`,
    ],
  }
}
