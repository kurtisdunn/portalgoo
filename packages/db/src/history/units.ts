/**
 * Default units for the agent's keys (SPEC.md "What it collects"), stored on the series when it's first seen so the
 * series API can say what a number means. Unknown keys (custom collectors, plugins) get none.
 */
const RULES: [RegExp, string][] = [
  [/(^|\.)(percent|busy_percent|cpu_percent)$/, '%'],
  [/^battery\.percent$/, '%'],
  [/^temp\./, '°C'],
  [/_bps$/, 'B/s'],
  [/^(mem|swap)\./, 'B'],
  [/^disk\..+\.(total|used|free)$/, 'B'],
  [/\.mem_bytes$/, 'B'],
  [/_bytes$/, 'B'],
  [/^uptime\.seconds$/, 's'],
  [/_ms$/, 'ms'],
  [/_seconds$/, 's'],
]

export function unitForKey(key: string): string | null {
  for (const [re, unit] of RULES) if (re.test(key)) return unit
  return null
}
