/**
 * The small JSONPath subset http-json fields use: `$.queue.items[0].size`, `$['odd key']`, `$.list[-1]`, and
 * `.length` on a list or text. No wildcards or filters: one path, one value.
 */

export type Step = string | number | { length: true }

export class JsonPathError extends Error {}

export function parsePath(path: string): Step[] {
  const p = path.trim()
  if (!p.startsWith('$')) throw new JsonPathError(`"${path}" should start with $, like $.queue.length`)
  const steps: Step[] = []
  let i = 1
  while (i < p.length) {
    const c = p[i]
    if (c === '.') {
      const m = /^[A-Za-z_$][\w$-]*/.exec(p.slice(i + 1))
      if (!m) throw new JsonPathError(`"${path}": expected a name after "." at character ${i + 1}`)
      steps.push(m[0] === 'length' ? { length: true } : m[0])
      i += 1 + m[0].length
    } else if (c === '[') {
      const rest = p.slice(i)
      const idx = /^\[(-?\d+)\]/.exec(rest)
      const quoted = /^\[(['"])((?:\\.|(?!\1).)*)\1\]/.exec(rest)
      if (idx) {
        steps.push(Number(idx[1]))
        i += idx[0].length
      } else if (quoted) {
        steps.push(quoted[2]!.replace(/\\(.)/g, '$1'))
        i += quoted[0].length
      } else throw new JsonPathError(`"${path}": expected [number] or ['name'] at character ${i + 1}`)
    } else throw new JsonPathError(`"${path}": unexpected "${c}" at character ${i + 1}`)
  }
  return steps
}

/** The value at `path`, or undefined when any step is missing. */
export function readPath(data: unknown, path: string | Step[]): unknown {
  const steps = typeof path === 'string' ? parsePath(path) : path
  let cur: unknown = data
  for (const s of steps) {
    if (cur == null) return undefined
    if (typeof s === 'object') {
      if (Array.isArray(cur) || typeof cur === 'string') cur = cur.length
      else if (typeof cur === 'object' && 'length' in cur) cur = (cur as Record<string, unknown>).length
      else return undefined
    } else if (typeof s === 'number') {
      if (!Array.isArray(cur)) return undefined
      cur = cur[s < 0 ? cur.length + s : s]
    } else {
      if (typeof cur !== 'object' || Array.isArray(cur)) return undefined
      cur = (cur as Record<string, unknown>)[s]
    }
  }
  return cur
}
