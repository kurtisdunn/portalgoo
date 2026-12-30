import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { brotliDecompressSync } from 'node:zlib'

export * from './google'

/**
 * Fonts for themes (SPEC.md, Themes and Settings > Fonts). Admins upload WOFF2 files into `<config>/fonts/`; Portalgoo
 * reads each file's family, weight and style from the font itself, names the file after them, serves it at
 * `/fonts/<file>` and declares it with @font-face, so a theme's `--font-sans: Nunito, sans-serif` finds it. A family
 * that isn't uploaded comes from Google Fonts instead (./google.ts).
 *
 * Reading the font is also the check: a file that isn't a well-formed WOFF2 with a name table is refused.
 */

export const MAX_FONT_BYTES = 2 * 1024 * 1024
export const FONT_FILE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,80}\.woff2$/

export class FontError extends Error {}

export interface FontInfo {
  family: string
  /** A single weight, or a range for variable fonts with a wght axis. */
  weight: number | [number, number]
  style: 'normal' | 'italic'
}
export interface InstalledFont extends FontInfo {
  file: string
  bytes: number
  /** Changes when the file does (size and modification time), for `?v=` on its URL. */
  version: string
}

// ------------------------------------------------------------------------------------------- WOFF2

const KNOWN_TAGS = (
  'cmap head hhea hmtx maxp name OS/2 post cvt  fpgm glyf loca prep CFF  VORG EBDT EBLC gasp hdmx kern LTSH PCLT ' +
  'VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG  sbix acnt avar bdat bloc bsln cvar ' +
  'fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill'
)
  .match(/.{4}\s?/g)!
  .map((t) => t.slice(0, 4))

function readBase128(buf: Buffer, pos: { at: number }): number {
  let value = 0
  for (let i = 0; i < 5; i++) {
    if (pos.at >= buf.length) throw new FontError('This WOFF2 file is cut short.')
    const byte = buf[pos.at++]!
    if (i === 0 && byte === 0x80) throw new FontError("This file isn't a valid WOFF2 font.")
    if (value & 0xfe000000) throw new FontError("This file isn't a valid WOFF2 font.")
    value = (value << 7) | (byte & 0x7f)
    if (!(byte & 0x80)) return value >>> 0
  }
  throw new FontError("This file isn't a valid WOFF2 font.")
}

/** The sfnt tables we need (name, OS/2, fvar), decompressed from a WOFF2 file. */
function woff2Tables(buf: Buffer, wanted: string[]): Map<string, Buffer> {
  if (buf.length < 48 || buf.toString('latin1', 0, 4) !== 'wOF2') throw new FontError("This file isn't a WOFF2 font.")
  if (buf.toString('latin1', 4, 8) === 'ttcf') throw new FontError('Font collections aren\'t supported. Upload one font per file.')
  const numTables = buf.readUInt16BE(12)
  const compressedSize = buf.readUInt32BE(20)
  const pos = { at: 48 }
  const dir: { tag: string; length: number }[] = []
  for (let i = 0; i < numTables; i++) {
    if (pos.at >= buf.length) throw new FontError('This WOFF2 file is cut short.')
    const flags = buf[pos.at++]!
    let tag: string
    if ((flags & 0x3f) === 0x3f) {
      tag = buf.toString('latin1', pos.at, pos.at + 4)
      pos.at += 4
    } else tag = KNOWN_TAGS[flags & 0x3f]!
    const version = flags >> 6
    const origLength = readBase128(buf, pos)
    const transformed = tag === 'glyf' || tag === 'loca' ? version === 0 : version !== 0
    const length = transformed ? readBase128(buf, pos) : origLength
    dir.push({ tag, length })
  }
  if (pos.at + compressedSize > buf.length) throw new FontError('This WOFF2 file is cut short.')
  let data: Buffer
  try {
    data = brotliDecompressSync(buf.subarray(pos.at, pos.at + compressedSize), { maxOutputLength: 64 * 1024 * 1024 })
  } catch {
    throw new FontError("This WOFF2 file's data is damaged.")
  }
  const out = new Map<string, Buffer>()
  let offset = 0
  for (const t of dir) {
    if (wanted.includes(t.tag)) {
      if (offset + t.length > data.length) throw new FontError("This WOFF2 file's data is damaged.")
      out.set(t.tag, data.subarray(offset, offset + t.length))
    }
    offset += t.length
  }
  return out
}

function familyFromName(name: Buffer): { text: string; typographic: boolean } | null {
  const count = name.readUInt16BE(2)
  const strings = name.readUInt16BE(4)
  const records: { platform: number; lang: number; id: number; text: string }[] = []
  for (let i = 0; i < count; i++) {
    const r = 6 + i * 12
    if (r + 12 > name.length) break
    const platform = name.readUInt16BE(r)
    const lang = name.readUInt16BE(r + 4)
    const id = name.readUInt16BE(r + 6)
    const len = name.readUInt16BE(r + 8)
    const off = strings + name.readUInt16BE(r + 10)
    if (id !== 1 && id !== 16) continue
    if (off + len > name.length) continue
    const raw = name.subarray(off, off + len)
    let text: string
    if (platform === 0 || platform === 3) text = Buffer.from(raw).swap16().toString('utf16le')
    else if (platform === 1) text = raw.toString('latin1')
    else continue
    records.push({ platform, lang, id, text: text.trim() })
  }
  const pick = (id: number) =>
    records.find((r) => r.id === id && r.platform === 3 && r.lang === 0x409) ??
    records.find((r) => r.id === id && r.platform !== 1) ??
    records.find((r) => r.id === id)
  const t = pick(16)
  if (t?.text) return { text: t.text, typographic: true }
  const f = pick(1)
  return f?.text ? { text: f.text, typographic: false } : null
}

/** Variable fonts without a typographic family name often append their default instance ("Nunito ExtraLight"). */
const INSTANCE_SUFFIX =
  /(\s+(Thin|Hairline|ExtraLight|Extra Light|UltraLight|Light|Regular|Book|Medium|SemiBold|Semi Bold|DemiBold|Bold|ExtraBold|Extra Bold|UltraBold|Black|Heavy|Italic|Oblique))+$/i

/** Family, weight and style, read from the font's own tables. */
export function readWoff2(buf: Buffer): FontInfo {
  try {
    return readWoff2Tables(buf)
  } catch (e) {
    // A table that points past its own end (a damaged name record, say) makes Buffer reads throw RangeError.
    if (e instanceof FontError) throw e
    throw new FontError("This font's tables are damaged.")
  }
}

function readWoff2Tables(buf: Buffer): FontInfo {
  const tables = woff2Tables(buf, ['name', 'OS/2', 'fvar'])
  const name = tables.get('name')
  if (!name || name.length < 6) throw new FontError("This font has no name table, so Portalgoo can't tell what it's called.")
  const raw = familyFromName(name)
  let family = raw ? cleanFamily(raw.text) : ''
  const fvarTable = tables.get('fvar')
  if (raw && !raw.typographic && fvarTable) family = family.replace(INSTANCE_SUFFIX, '') || family
  if (!family) throw new FontError("This font doesn't say what family it belongs to.")
  let weight: FontInfo['weight'] = 400
  let style: FontInfo['style'] = 'normal'
  const os2 = tables.get('OS/2')
  if (os2 && os2.length >= 64) {
    weight = os2.readUInt16BE(4) || 400
    if (os2.readUInt16BE(62) & 0x201) style = 'italic' // ITALIC or OBLIQUE
  }
  const fvar = tables.get('fvar')
  if (fvar && fvar.length >= 16) {
    const axesAt = fvar.readUInt16BE(4)
    const axisCount = fvar.readUInt16BE(8)
    const axisSize = fvar.readUInt16BE(10)
    for (let i = 0; i < axisCount; i++) {
      const a = axesAt + i * axisSize
      if (a + 20 > fvar.length) break
      if (fvar.toString('latin1', a, a + 4) !== 'wght') continue
      const min = Math.round(fvar.readInt32BE(a + 4) / 65536)
      const max = Math.round(fvar.readInt32BE(a + 12) / 65536)
      if (min >= 1 && max <= 1000 && min < max) weight = [min, max]
    }
  }
  return { family, weight, style }
}

/** Family names are used inside CSS strings and file names: letters, digits, spaces, dots and dashes only. */
export function cleanFamily(s: string): string {
  return s
    .replace(/[^\p{L}\p{N} ._-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64)
}

export function fileNameFor(info: FontInfo): string {
  let slug = info.family.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'font'
  // Names with other letters (思源黑体) would all collapse to the same file; a short hash of the family keeps them apart.
  if (/[^A-Za-z0-9 _-]/.test(info.family))
    slug += '-' + createHash('sha256').update(info.family).digest('hex').slice(0, 8)
  const w = Array.isArray(info.weight) ? `${info.weight[0]}-${info.weight[1]}` : String(info.weight)
  return `${slug}-${w}${info.style === 'italic' ? '-italic' : ''}.woff2`
}

// ------------------------------------------------------------------------------------------- the folder

const fontVersion = (mtimeMs: number, size: number) => `${Math.floor(mtimeMs).toString(36)}${size.toString(36)}`

const cache = new Map<string, { mtimeMs: number; size: number; info: FontInfo | null }>()

export async function listFonts(dir: string): Promise<InstalledFont[]> {
  let names: string[]
  try {
    names = await readdir(dir)
  } catch {
    return []
  }
  const fonts: InstalledFont[] = []
  for (const file of names.filter((n) => FONT_FILE.test(n)).sort()) {
    const path = join(dir, file)
    try {
      const s = await stat(path)
      let hit = cache.get(path)
      if (!hit || hit.mtimeMs !== s.mtimeMs || hit.size !== s.size) {
        let info: FontInfo | null = null
        try {
          info = readWoff2(await readFile(path))
        } catch {
          info = null // a damaged file is skipped, not fatal
        }
        hit = { mtimeMs: s.mtimeMs, size: s.size, info }
        cache.set(path, hit)
      }
      if (hit.info) fonts.push({ ...hit.info, file, bytes: s.size, version: fontVersion(s.mtimeMs, s.size) })
    } catch {
      // removed while listing
    }
  }
  return fonts
}

/** Checks and stores an uploaded font. The same family, weight and style replaces the earlier file. */
export async function saveFont(dir: string, data: Buffer): Promise<InstalledFont> {
  if (data.length > MAX_FONT_BYTES) throw new FontError('That font is over 2 MB. Upload a subset (for example Latin only).')
  const info = readWoff2(data)
  const file = fileNameFor(info)
  await mkdir(dir, { recursive: true })
  const tmp = join(dir, `.${file}.${process.pid}.tmp`)
  await writeFile(tmp, data)
  await rename(tmp, join(dir, file))
  const st = await stat(join(dir, file))
  return { ...info, file, bytes: data.length, version: fontVersion(st.mtimeMs, st.size) }
}

export async function deleteFont(dir: string, file: string): Promise<void> {
  if (!FONT_FILE.test(file)) throw new FontError("That isn't a font file name.")
  await rm(join(dir, file), { force: true })
}

export async function readFontFile(dir: string, file: string): Promise<Buffer | null> {
  if (!FONT_FILE.test(file)) return null
  try {
    return await readFile(join(dir, file))
  } catch {
    return null
  }
}

// ------------------------------------------------------------------------------------------- CSS

/** @font-face rules for every installed font, served from `urlBase` (normally /fonts). */
export function fontFaceCss(fonts: InstalledFont[], urlBase = '/fonts'): string {
  return fonts
    .map((f) => {
      const weight = Array.isArray(f.weight) ? `${f.weight[0]} ${f.weight[1]}` : String(f.weight)
      return `@font-face{font-family:"${cleanFamily(f.family)}";src:url("${urlBase}/${f.file}?v=${f.version}") format("woff2");font-weight:${weight};font-style:${f.style};font-display:swap}`
    })
    .join('')
}

const GENERIC = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  'math',
  'emoji',
  'fangsong',
  '-apple-system',
  'blinkmacsystemfont',
  'apple color emoji',
  'segoe ui emoji',
  'segoe ui symbol',
  'noto color emoji',
  'inherit',
  'initial',
])

/**
 * The first named family in each `--font-*` value of a theme (the one it's designed around), skipping generic and
 * system names and `var(...)` references.
 */
export function themeFontFamilies(vars: Record<string, string>): string[] {
  const out = new Set<string>()
  for (const [k, v] of Object.entries(vars)) {
    if (!k.startsWith('font-')) continue
    const first = v.split(',')[0]?.trim().replace(/^["']|["']$/g, '') ?? ''
    if (!first || first.startsWith('var(') || GENERIC.has(first.toLowerCase())) continue
    out.add(first)
  }
  return [...out]
}
