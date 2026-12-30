/**
 * Checks every relative link in the docs (and the README and CONTRIBUTING) points at a file that exists, and every
 * #anchor at a heading in it, so moving or renaming a section can't leave broken links behind. Run by scripts/ci.sh.
 *
 *   pnpm exec tsx scripts/check-doc-links.mts
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, normalize, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const files = [
  ...readdirSync(join(ROOT, 'docs'))
    .filter((f) => f.endsWith('.md'))
    .map((f) => join('docs', f)),
  'README.md',
  'CONTRIBUTING.md',
]

/** GitHub's heading anchors: lower case, punctuation dropped, spaces to dashes. */
function anchors(path: string): Set<string> {
  const out = new Set<string>()
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = /^#{1,6}\s+(.*)$/.exec(line)
    if (m) out.add(m[1]!.trim().toLowerCase().replace(/[^\w\- ]/g, '').replace(/ /g, '-'))
  }
  return out
}

const problems: string[] = []
for (const f of files) {
  const text = readFileSync(join(ROOT, f), 'utf8').replace(/```[\s\S]*?```/g, '')
  for (const [, link] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    // Web links, and site paths like /owner/repo/releases that point at the git server rather than a file here.
    if (/^(https?:|mailto:|\/)/.test(link!)) continue
    const [path, frag] = link!.split('#') as [string, string | undefined]
    const target = path ? normalize(join(ROOT, dirname(f), path)) : join(ROOT, f)
    if (!existsSync(target)) problems.push(`${f}: ${link} (no such file)`)
    else if (frag && target.endsWith('.md') && !anchors(target).has(frag)) problems.push(`${f}: ${link} (no such heading)`)
  }
}
if (problems.length) {
  console.error(`Broken links in the docs:\n  ${problems.join('\n  ')}`)
  process.exit(1)
}
console.log(`Links in ${files.length} pages are fine.`)
