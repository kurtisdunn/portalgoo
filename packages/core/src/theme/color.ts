/**
 * Just enough CSS colour parsing to check a theme's chart palette: hex, rgb(), hsl(), oklch(), oklab(),
 * and bare "H S% L%" triplets (older shadcn themes). Returns sRGB in 0..1, clamped; null if it can't tell.
 */
export type RGB = [number, number, number]

const num = (s: string, percentScale = 1) => (s.endsWith('%') ? (parseFloat(s) / 100) * percentScale : parseFloat(s))

const lin2s = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)
const clamp01 = (c: number) => Math.max(0, Math.min(1, c))

function oklabToSrgb(L: number, a: number, b: number): RGB {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((c) => clamp01(lin2s(c))) as RGB
}

function hslToSrgb(h: number, s: number, l: number): RGB {
  const k = (n: number) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return [f(0), f(8), f(4)].map(clamp01) as RGB
}

export function parseColor(input: string): RGB | null {
  const v = input.trim().toLowerCase()
  let m = /^#([0-9a-f]{3}|[0-9a-f]{6})([0-9a-f]{2})?$/.exec(v)
  if (m) {
    const h = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join('') : m[1]!
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as RGB
  }
  m = /^([a-z]+)\((.*)\)$/.exec(v)
  const fn = m ? m[1]! : 'hsl'
  const body = m ? m[2]! : v
  const parts = body.split('/')[0]!.replace(/,/g, ' ').trim().split(/\s+/)
  if (parts.length < 3) return null
  const [p0, p1, p2] = parts as [string, string, string]
  if ([p0, p1, p2].some((p) => Number.isNaN(parseFloat(p)))) return null
  switch (fn) {
    case 'oklch': {
      const L = num(p0),
        C = num(p1, 0.4),
        H = (parseFloat(p2) * Math.PI) / 180
      return oklabToSrgb(L, C * Math.cos(H), C * Math.sin(H))
    }
    case 'oklab':
      return oklabToSrgb(num(p0), num(p1, 0.4), num(p2, 0.4))
    case 'rgb':
    case 'rgba':
      return [p0, p1, p2].map((p) => clamp01(p.endsWith('%') ? num(p) : parseFloat(p) / 255)) as RGB
    case 'hsl':
    case 'hsla':
      return hslToSrgb(parseFloat(p0), num(p1), num(p2))
    default:
      return null
  }
}

export function toHex([r, g, b]: RGB): string {
  return (
    '#' +
    [r, g, b]
      .map((c) =>
        Math.round(c * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  )
}
