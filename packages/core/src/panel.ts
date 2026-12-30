/**
 * Detail panels: what an integration shows in the machine view of the host it runs on (`host:` on the instance),
 * beyond its tile. Declarative, so integrations stay free of React and the worker never loads UI code. An integration
 * returns them as `Stats.data.panel`; the web app draws each section as a card in the order given.
 */
import { FORMATS, type Format } from './format'

/** Colours a stat or row: ok (green dot), warn (amber), bad (red), muted (greyed out). Omit for plain. */
export type PanelTone = 'ok' | 'warn' | 'bad' | 'muted'

export interface PanelStat {
  label: string
  value: number | string | null
  format?: Format
  /** Unit for `number` and `perSecond` values: "ms". */
  unit?: string
  tone?: PanelTone
  /** A short line under the value: "update available". */
  note?: string
}

export interface PanelColumn {
  label: string
  format?: Format
  unit?: string
}

export interface PanelRow {
  cells: (number | string | null)[]
  tone?: PanelTone
}

interface SectionBase {
  title: string
  /** One line under the title: "3 devices, all online". */
  summary?: string
  /** Spans both columns on wide screens. */
  wide?: boolean
}

export type PanelSection =
  | (SectionBase & { kind: 'stats'; stats: PanelStat[] })
  | (SectionBase & { kind: 'table'; columns: PanelColumn[]; rows: PanelRow[] })
  /** A chart of the instance's own history keys (declared in `history`), over the machine view's range. */
  | (SectionBase & { kind: 'chart'; history: string[]; style?: 'area' | 'line' })

export interface Panel {
  sections: PanelSection[]
}

const TONES = new Set(['ok', 'warn', 'bad', 'muted'])
const FORMAT_SET = new Set<string>(FORMATS)
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' ? v : undefined)
const cell = (v: unknown): number | string | null =>
  typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)) ? v : null
const fmt = (v: unknown) => (typeof v === 'string' && FORMAT_SET.has(v) ? (v as Format) : undefined)
const tone = (v: unknown) => (typeof v === 'string' && TONES.has(v) ? (v as PanelTone) : undefined)

/**
 * The panel in an integration's `data`, checked: malformed sections are dropped rather than breaking the page, since
 * the data comes from third-party integration code.
 */
export function panelOf(data: unknown): Panel | null {
  if (!isObj(data) || !isObj(data.panel) || !Array.isArray(data.panel.sections)) return null
  const sections: PanelSection[] = []
  for (const s of data.panel.sections) {
    if (!isObj(s) || !str(s.title)) continue
    const base: SectionBase = { title: s.title as string }
    if (str(s.summary)) base.summary = s.summary as string
    if (s.wide === true) base.wide = true
    if (s.kind === 'stats' && Array.isArray(s.stats)) {
      const stats = s.stats.filter(isObj).flatMap((x): PanelStat[] => {
        if (!str(x.label)) return []
        const out: PanelStat = { label: x.label as string, value: cell(x.value) }
        if (fmt(x.format)) out.format = fmt(x.format)
        if (str(x.unit)) out.unit = x.unit as string
        if (tone(x.tone)) out.tone = tone(x.tone)
        if (str(x.note)) out.note = x.note as string
        return [out]
      })
      if (stats.length) sections.push({ ...base, kind: 'stats', stats })
    } else if (s.kind === 'table' && Array.isArray(s.columns) && Array.isArray(s.rows)) {
      const columns = s.columns.filter(isObj).flatMap((c): PanelColumn[] => {
        if (!str(c.label)) return []
        const out: PanelColumn = { label: c.label as string }
        if (fmt(c.format)) out.format = fmt(c.format)
        if (str(c.unit)) out.unit = c.unit as string
        return [out]
      })
      const rows = s.rows.filter(isObj).flatMap((r): PanelRow[] => {
        if (!Array.isArray(r.cells)) return []
        const out: PanelRow = { cells: columns.map((_, i) => cell((r.cells as unknown[])[i])) }
        if (tone(r.tone)) out.tone = tone(r.tone)
        return [out]
      })
      if (columns.length) sections.push({ ...base, kind: 'table', columns, rows })
    } else if (s.kind === 'chart' && Array.isArray(s.history)) {
      const history = s.history.filter((k): k is string => typeof k === 'string' && k.length > 0).slice(0, 6)
      if (history.length) sections.push({ ...base, kind: 'chart', history, style: s.style === 'line' ? 'line' : 'area' })
    }
  }
  return sections.length ? { sections } : null
}
