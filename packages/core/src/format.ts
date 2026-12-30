/**
 * Number, unit and time formatting shared by tiles, cards, charts and log lines (SPEC.md "Charts").
 *
 * - Bytes are decimal (1 GB = 1,000,000,000 bytes), as disks are sold and Finder shows them.
 * - Rates are per second. Byte rates read "1.2 MB/s"; bit rates "96 Mbit/s".
 * - Percentages take 0 to 100, not 0 to 1.
 * - Times are epoch seconds (UTC) or Dates. Dates and clock times show in the given time zone, else the runtime's.
 * - Fewer than 10 of a unit gets one decimal ("6.1 GB"), 10 or more gets none ("212 GB"). A trailing ".0" is dropped.
 *
 * Every formatter has a `...Parts` form returning `{ value, unit }`, so a tile can set the unit smaller.
 */

export const EMPTY = '–'
export const DEFAULT_LOCALE = 'en-GB'

export interface Parts {
  value: string
  unit: string
}

export interface FormatOptions {
  locale?: string
  /** IANA zone for dates and clock times. Default: the runtime's (the browser's, in the browser). */
  timeZone?: string
  /** Override the automatic decimals rule. */
  decimals?: number
}

/** The formats an integration field (or a chart series) can declare. */
export const FORMATS = [
  'number', // 3,360 or 6.1
  'integer', // 3,360
  'percent', // 14%
  'bytes', // 212 GB
  'bytesPerSecond', // 1.2 MB/s
  'bitsPerSecond', // value given in bits/s: 96 Mbit/s
  'perSecond', // 12/s (transactions, queries); the field's unit goes before "/s"
  'celsius', // 52 °C
  'duration', // seconds: 3 days
  'timestamp', // epoch seconds: 5 min ago
  'ratio', // 1.25
  'text', // shown as is
] as const
export type Format = (typeof FORMATS)[number]

export const join = (p: Parts): string => (p.unit ? (p.unit === '%' ? `${p.value}%` : `${p.value} ${p.unit}`) : p.value)

const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

/** The automatic decimals rule: one decimal under 10, none from 10. */
function autoDecimals(n: number): number {
  const a = Math.abs(n)
  return a !== 0 && a < 10 ? 1 : 0
}

export function formatNumber(n: number | null | undefined, opts: FormatOptions = {}): string {
  if (!isNum(n)) return EMPTY
  const d = opts.decimals ?? autoDecimals(n)
  return new Intl.NumberFormat(opts.locale ?? DEFAULT_LOCALE, {
    maximumFractionDigits: d,
    minimumFractionDigits: 0,
  }).format(n)
}

export function formatInteger(n: number | null | undefined, opts: FormatOptions = {}): string {
  return formatNumber(isNum(n) ? Math.round(n) : n, { ...opts, decimals: 0 })
}

function scaled(n: number, step: number, units: readonly string[], opts: FormatOptions): Parts {
  let i = 0
  let v = n
  while (Math.abs(v) >= step && i < units.length - 1) {
    v /= step
    i++
  }
  // 999.6 kB rounds to "1,000 kB"; move up a unit instead.
  if (i < units.length - 1 && Math.round(Math.abs(v)) >= step) {
    v /= step
    i++
  }
  return {
    value: formatNumber(v, { ...opts, decimals: opts.decimals ?? (i === 0 ? 0 : autoDecimals(v)) }),
    unit: units[i]!,
  }
}

const BYTE_UNITS = ['B', 'kB', 'MB', 'GB', 'TB', 'PB'] as const
const BIT_RATE_UNITS = ['bit/s', 'kbit/s', 'Mbit/s', 'Gbit/s', 'Tbit/s'] as const

export function formatBytesParts(n: number | null | undefined, opts: FormatOptions = {}): Parts {
  if (!isNum(n)) return { value: EMPTY, unit: '' }
  return scaled(n, 1000, BYTE_UNITS, opts)
}
export const formatBytes = (n: number | null | undefined, opts?: FormatOptions) => join(formatBytesParts(n, opts))

/** Bytes per second: "1.2 MB/s". */
export function formatBytesPerSecondParts(n: number | null | undefined, opts: FormatOptions = {}): Parts {
  const p = formatBytesParts(n, opts)
  return p.unit ? { value: p.value, unit: `${p.unit}/s` } : p
}
export const formatBytesPerSecond = (n: number | null | undefined, opts?: FormatOptions) =>
  join(formatBytesPerSecondParts(n, opts))

/** Bits per second (network links): "96 Mbit/s". Pass bits, not bytes. */
export function formatBitsPerSecondParts(n: number | null | undefined, opts: FormatOptions = {}): Parts {
  if (!isNum(n)) return { value: EMPTY, unit: '' }
  return scaled(n, 1000, BIT_RATE_UNITS, opts)
}
export const formatBitsPerSecond = (n: number | null | undefined, opts?: FormatOptions) =>
  join(formatBitsPerSecondParts(n, opts))

/** Counts per second: "12/s", or "12 tx/s" with a unit. */
export function formatPerSecondParts(n: number | null | undefined, unit = '', opts: FormatOptions = {}): Parts {
  if (!isNum(n)) return { value: EMPTY, unit: '' }
  return { value: formatNumber(n, opts), unit: unit ? `${unit}/s` : '/s' }
}
export const formatPerSecond = (n: number | null | undefined, unit = '', opts?: FormatOptions) => {
  const p = formatPerSecondParts(n, unit, opts)
  return p.unit === '/s' ? `${p.value}/s` : join(p)
}

/** 0 to 100: "14%", "9.5%". */
export function formatPercentParts(n: number | null | undefined, opts: FormatOptions = {}): Parts {
  if (!isNum(n)) return { value: EMPTY, unit: '' }
  return { value: formatNumber(n, opts), unit: '%' }
}
export const formatPercent = (n: number | null | undefined, opts?: FormatOptions) => join(formatPercentParts(n, opts))

export function formatCelsiusParts(n: number | null | undefined, opts: FormatOptions = {}): Parts {
  if (!isNum(n)) return { value: EMPTY, unit: '' }
  return { value: formatNumber(n, { ...opts, decimals: opts.decimals ?? 0 }), unit: '°C' }
}
export const formatCelsius = (n: number | null | undefined, opts?: FormatOptions) => join(formatCelsiusParts(n, opts))

// ---------------------------------------------------------------------------------------------- durations

const DURATION_UNITS = [
  { s: 365 * 86400, one: 'year', many: 'years', short: 'y' },
  { s: 86400, one: 'day', many: 'days', short: 'd' },
  { s: 3600, one: 'hour', many: 'hours', short: 'h' },
  { s: 60, one: 'min', many: 'min', short: 'm' },
  { s: 1, one: 'second', many: 'seconds', short: 's' },
] as const

/**
 * Seconds as words, largest whole unit: "3 days", "1 hour", "4 min", "12 seconds".
 * `style: 'short'` gives the two largest units compactly: "3d 4h", "4m 12s".
 */
export function formatDuration(
  seconds: number | null | undefined,
  opts: FormatOptions & { style?: 'long' | 'short' } = {},
): string {
  if (!isNum(seconds)) return EMPTY
  const s = Math.max(0, Math.floor(Math.abs(seconds)))
  if (opts.style === 'short') {
    const i = DURATION_UNITS.findIndex((u) => s >= u.s)
    if (i < 0) return '0s'
    const big = DURATION_UNITS[i]!
    const k = Math.floor(s / big.s)
    const next = DURATION_UNITS[i + 1]
    const k2 = next ? Math.floor((s - k * big.s) / next.s) : 0
    return next && k2 > 0 ? `${k}${big.short} ${k2}${next.short}` : `${k}${big.short}`
  }
  for (const u of DURATION_UNITS) {
    const k = Math.floor(s / u.s)
    if (k >= 1) return `${formatInteger(k, opts)} ${k === 1 ? u.one : u.many}`
  }
  return '0 seconds'
}

/** "Up 3 days". */
export const formatUptime = (seconds: number | null | undefined, opts?: FormatOptions) =>
  isNum(seconds) ? `Up ${formatDuration(seconds, opts)}` : EMPTY

// ---------------------------------------------------------------------------------------------- times

export type Instant = number | Date

/** Epoch seconds or a Date to epoch milliseconds. */
export const toMs = (t: Instant): number => (t instanceof Date ? t.getTime() : t * 1000)

/** "1 Dec 2026". */
export function formatDate(t: Instant | null | undefined, opts: FormatOptions = {}): string {
  if (t == null) return EMPTY
  return new Intl.DateTimeFormat(opts.locale ?? DEFAULT_LOCALE, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: opts.timeZone,
  }).format(toMs(t))
}

/** "03:31", 24-hour. */
export function formatTime(t: Instant | null | undefined, opts: FormatOptions = {}): string {
  if (t == null) return EMPTY
  return new Intl.DateTimeFormat(opts.locale ?? DEFAULT_LOCALE, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: opts.timeZone,
  }).format(toMs(t))
}

/** "1 Dec 2026, 03:31". */
export const formatDateTime = (t: Instant | null | undefined, opts: FormatOptions = {}) =>
  t == null ? EMPTY : `${formatDate(t, opts)}, ${formatTime(t, opts)}`

/**
 * Relative to now: "just now" (under 45 s), "5 min ago", "3 hours ago", "yesterday", "4 days ago", then the date
 * past 30 days. Future times read "in 5 min".
 */
export function formatRelativeTime(
  t: Instant | null | undefined,
  now: Instant = new Date(),
  opts: FormatOptions = {},
): string {
  if (t == null) return EMPTY
  const diff = Math.round((toMs(now) - toMs(t)) / 1000)
  const a = Math.abs(diff)
  if (a < 45) return 'just now'
  if (a >= 30 * 86400) return formatDate(t, opts)
  if (diff > 0 && a >= 86400 && a < 2 * 86400) return 'yesterday'
  const words = formatDuration(a < 3600 ? Math.max(60, a) : a, opts)
  return diff > 0 ? `${words} ago` : `in ${words}`
}

// ---------------------------------------------------------------------------------------------- by format name

/** Formats a value by its declared format, as parts. Strings pass through; null and NaN become "–". */
export function formatParts(
  value: number | string | null | undefined,
  format: Format,
  opts: FormatOptions & { unit?: string; now?: Instant } = {},
): Parts {
  if (typeof value === 'string') return { value, unit: format === 'text' ? '' : (opts.unit ?? '') }
  if (!isNum(value)) return { value: EMPTY, unit: '' }
  switch (format) {
    case 'integer':
      return { value: formatInteger(value, opts), unit: opts.unit ?? '' }
    case 'percent':
      return formatPercentParts(value, opts)
    case 'bytes':
      return formatBytesParts(value, opts)
    case 'bytesPerSecond':
      return formatBytesPerSecondParts(value, opts)
    case 'bitsPerSecond':
      return formatBitsPerSecondParts(value, opts)
    case 'perSecond':
      return formatPerSecondParts(value, opts.unit, opts)
    case 'celsius':
      return formatCelsiusParts(value, opts)
    case 'duration':
      return { value: formatDuration(value, opts), unit: '' }
    case 'timestamp':
      return { value: formatRelativeTime(value, opts.now, opts), unit: '' }
    case 'ratio':
      return { value: formatNumber(value, { ...opts, decimals: opts.decimals ?? 2 }), unit: '' }
    case 'text':
      return { value: String(value), unit: '' }
    case 'number':
    default:
      return { value: formatNumber(value, opts), unit: opts.unit ?? '' }
  }
}

/** Formats a value by its declared format: `formatValue(212e9, 'bytes')` is "212 GB". */
export function formatValue(
  value: number | string | null | undefined,
  format: Format,
  opts: FormatOptions & { unit?: string; now?: Instant } = {},
): string {
  const p = formatParts(value, format, opts)
  if (format === 'perSecond' && p.unit === '/s') return `${p.value}/s`
  return join(p)
}
