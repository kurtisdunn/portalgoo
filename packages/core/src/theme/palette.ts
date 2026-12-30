import type { RGB } from './color'

/**
 * Checks a categorical chart palette the way the dataviz method does (SPEC.md, Charts > Colour):
 * lightness band, chroma floor, colour-blind separation of adjacent slots (Machado 2009 simulation, OKLab
 * distance x100), a normal-vision floor, and contrast against the chart surface. Thresholds match the dataviz
 * validator so a theme checked here gets the same verdict as one checked by hand.
 */

const BAND = { light: [0.43, 0.77], dark: [0.48, 0.67] } as const
const CHROMA_FLOOR = 0.1
const CVD_TARGET = 8
const CVD_FLOOR = 6
const NORMAL_FLOOR = 15
const CONTRAST_MIN = 3

const MACHADO = {
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
} as const

const s2lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const lin = (c: RGB): RGB => c.map(s2lin) as RGB

function oklabFromLin([r, g, b]: RGB): RGB {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

function simulate(c: RGB, kind: keyof typeof MACHADO): RGB {
  const [r, g, b] = lin(c)
  return MACHADO[kind].map((row) => Math.max(0, Math.min(1, row[0] * r + row[1] * g + row[2] * b))) as RGB
}

function deltaE(a: RGB, b: RGB, kind?: keyof typeof MACHADO): number {
  const x = oklabFromLin(kind ? simulate(a, kind) : lin(a))
  const y = oklabFromLin(kind ? simulate(b, kind) : lin(b))
  return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2])
}

const relLum = (c: RGB) => {
  const [r, g, b] = lin(c)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export const contrast = (a: RGB, b: RGB) => {
  const [hi, lo] = [relLum(a), relLum(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

export type CheckState = 'pass' | 'warn' | 'fail'
export interface PaletteCheck {
  name: string
  state: CheckState
  detail: string
}
export interface PaletteReport {
  mode: 'light' | 'dark'
  state: CheckState // worst of the checks
  checks: PaletteCheck[]
}

export function checkPalette(colors: RGB[], surface: RGB, mode: 'light' | 'dark'): PaletteReport {
  const checks: PaletteCheck[] = []
  const labs = colors.map((c) => oklabFromLin(lin(c)))
  const [lo, hi] = BAND[mode]

  const off = labs.map((l, i) => [i + 1, l[0]] as const).filter(([, L]) => L < lo || L > hi)
  checks.push({
    name: 'Lightness band',
    state: off.length ? 'fail' : 'pass',
    detail: off.length
      ? `Slot ${off.map(([i, L]) => `${i} (L ${L.toFixed(2)})`).join(', ')} outside ${lo} to ${hi}`
      : `All inside ${lo} to ${hi}`,
  })

  const grey = labs.map((l, i) => [i + 1, Math.hypot(l[1], l[2])] as const).filter(([, c]) => c < CHROMA_FLOOR)
  checks.push({
    name: 'Chroma floor',
    state: grey.length ? 'fail' : 'pass',
    detail: grey.length ? `Slot ${grey.map(([i]) => i).join(', ')} reads as grey` : `All at least ${CHROMA_FLOOR}`,
  })

  let worst = { d: Infinity, pair: '', kind: '' }
  let worstNormal = { d: Infinity, pair: '' }
  for (let i = 0; i + 1 < colors.length; i++) {
    const pair = `${i + 1} and ${i + 2}`
    for (const kind of ['protan', 'deutan'] as const) {
      const d = deltaE(colors[i]!, colors[i + 1]!, kind)
      if (d < worst.d) worst = { d, pair, kind }
    }
    const n = deltaE(colors[i]!, colors[i + 1]!)
    if (n < worstNormal.d) worstNormal = { d: n, pair }
  }
  if (colors.length > 1) {
    checks.push({
      name: 'Colour-blind separation',
      state: worst.d >= CVD_TARGET ? 'pass' : worst.d >= CVD_FLOOR ? 'warn' : 'fail',
      detail: `Closest neighbours: slots ${worst.pair}, ΔE ${worst.d.toFixed(1)} (${worst.kind})`,
    })
    checks.push({
      name: 'Normal-vision floor',
      state: worstNormal.d >= NORMAL_FLOOR ? 'pass' : 'fail',
      detail: `Closest neighbours: slots ${worstNormal.pair}, ΔE ${worstNormal.d.toFixed(1)}`,
    })
  }

  const low = colors.map((c, i) => [i + 1, contrast(c, surface)] as const).filter(([, r]) => r < CONTRAST_MIN)
  checks.push({
    name: 'Contrast with cards',
    state: low.length ? 'warn' : 'pass',
    detail: low.length
      ? `Slot ${low.map(([i, r]) => `${i} (${r.toFixed(2)}:1)`).join(', ')} below 3:1; charts will label their lines`
      : 'All at least 3:1',
  })

  const state: CheckState = checks.some((c) => c.state === 'fail')
    ? 'fail'
    : checks.some((c) => c.state === 'warn')
      ? 'warn'
      : 'pass'
  return { mode, state, checks }
}
