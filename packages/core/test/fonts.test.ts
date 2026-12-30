import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brotliCompressSync } from 'node:zlib'
import { afterAll, describe, expect, it } from 'vitest'
import {
  deleteFont,
  fontFaceCss,
  FontError,
  listFonts,
  readFontFile,
  readWoff2,
  saveFont,
  themeFontFamilies,
} from '../src/fonts'

// ------------------------------------------------------------------------------------------- a tiny WOFF2 maker

function nameTable(family: string, typographic?: string): Buffer {
  const recs = [{ id: 1, text: family }, ...(typographic ? [{ id: 16, text: typographic }] : [])]
  const strings = recs.map((r) => Buffer.from(r.text, 'utf16le').swap16())
  const head = Buffer.alloc(6 + recs.length * 12)
  head.writeUInt16BE(0, 0)
  head.writeUInt16BE(recs.length, 2)
  head.writeUInt16BE(head.length, 4)
  let off = 0
  recs.forEach((r, i) => {
    const at = 6 + i * 12
    head.writeUInt16BE(3, at) // Windows
    head.writeUInt16BE(1, at + 2) // Unicode BMP
    head.writeUInt16BE(0x409, at + 4)
    head.writeUInt16BE(r.id, at + 6)
    head.writeUInt16BE(strings[i]!.length, at + 8)
    head.writeUInt16BE(off, at + 10)
    off += strings[i]!.length
  })
  return Buffer.concat([head, ...strings])
}
function os2(weight: number, italic: boolean): Buffer {
  const b = Buffer.alloc(96)
  b.writeUInt16BE(4, 0)
  b.writeUInt16BE(weight, 4)
  b.writeUInt16BE(italic ? 1 : 0x40, 62)
  return b
}
function fvar(min: number, max: number): Buffer {
  const b = Buffer.alloc(16 + 20)
  b.writeUInt16BE(1, 0)
  b.writeUInt16BE(16, 4)
  b.writeUInt16BE(1, 8)
  b.writeUInt16BE(20, 10)
  b.write('wght', 16, 'latin1')
  b.writeInt32BE(min * 65536, 20)
  b.writeInt32BE(400 * 65536, 24)
  b.writeInt32BE(max * 65536, 28)
  return b
}
const TAG_INDEX: Record<string, number> = { head: 1, name: 5, 'OS/2': 6, fvar: 47 }
function woff2(tables: [string, Buffer][]): Buffer {
  const dir: number[] = []
  for (const [tag, data] of tables) {
    dir.push(TAG_INDEX[tag]!)
    // UIntBase128 of the length (fits in two bytes here)
    if (data.length < 128) dir.push(data.length)
    else dir.push(0x80 | (data.length >> 7), data.length & 0x7f)
  }
  const compressed = brotliCompressSync(Buffer.concat(tables.map(([, d]) => d)))
  const header = Buffer.alloc(48)
  header.write('wOF2', 0, 'latin1')
  header.writeUInt32BE(0x00010000, 4)
  header.writeUInt16BE(tables.length, 12)
  header.writeUInt32BE(compressed.length, 20)
  const out = Buffer.concat([header, Buffer.from(dir), compressed])
  out.writeUInt32BE(out.length, 8)
  return out
}

const nunito = woff2([
  ['head', Buffer.alloc(54)],
  ['name', nameTable('Nunito ExtraLight')], // as Google's variable Nunito names itself
  ['OS/2', os2(400, false)],
  ['fvar', fvar(200, 1000)],
])
const chewy = woff2([['name', nameTable('Chewy')], ['OS/2', os2(400, false)]])
const archivoBlack = woff2([['name', nameTable('Archivo Black')], ['OS/2', os2(400, false)]]) // static: name kept
const italic = woff2([['name', nameTable('Fira Sans Bold Italic', 'Fira Sans')], ['OS/2', os2(700, true)]])

const dir = await mkdtemp(join(tmpdir(), 'portalgoo-fonts-'))
afterAll(() => rm(dir, { recursive: true, force: true }))

describe('fonts', () => {
  it('reads family, weight range and style from the font itself', () => {
    expect(readWoff2(nunito)).toEqual({ family: 'Nunito', weight: [200, 1000], style: 'normal' })
    expect(readWoff2(chewy)).toEqual({ family: 'Chewy', weight: 400, style: 'normal' })
    expect(readWoff2(archivoBlack).family).toBe('Archivo Black')
    expect(readWoff2(italic)).toEqual({ family: 'Fira Sans', weight: 700, style: 'italic' })
  })

  it('refuses anything that is not a well-formed WOFF2', () => {
    expect(() => readWoff2(Buffer.from('<svg onload="alert(1)"></svg>'.padEnd(64)))).toThrow(FontError)
    expect(() => readWoff2(nunito.subarray(0, 60))).toThrow(FontError)
    const noName = woff2([['OS/2', os2(400, false)]])
    expect(() => readWoff2(noName)).toThrow(/name table/)
    // A UTF-16 name record with an odd length (Buffer.swap16 throws a RangeError on those).
    const badName = nameTable('Chewy')
    badName.writeUInt16BE(9, 6 + 8)
    expect(() => readWoff2(woff2([['name', badName]]))).toThrow(FontError)
    const broken = Buffer.from(nunito)
    broken.fill(0xff, 60)
    expect(() => readWoff2(broken)).toThrow(FontError)
  })

  it('saves under a name made from the font, lists, serves and deletes', async () => {
    expect((await saveFont(dir, nunito)).file).toBe('Nunito-200-1000.woff2')
    expect((await saveFont(dir, italic)).file).toBe('Fira-Sans-700-italic.woff2')
    await saveFont(dir, chewy)
    await saveFont(dir, chewy) // same face again replaces it
    await writeFile(join(dir, 'junk.woff2'), 'not a font') // skipped when listing
    const fonts = await listFonts(dir)
    expect(fonts.map((f) => f.file)).toEqual(['Chewy-400.woff2', 'Fira-Sans-700-italic.woff2', 'Nunito-200-1000.woff2'])
    expect(await readFontFile(dir, 'Chewy-400.woff2')).toEqual(chewy)
    expect(await readFontFile(dir, '../secrets.woff2')).toBeNull()
    expect(await readFontFile(dir, 'x.woff2/../../etc/passwd')).toBeNull()
    await expect(deleteFont(dir, '../x.woff2')).rejects.toThrow(FontError)
    await deleteFont(dir, 'Chewy-400.woff2')
    expect((await readdir(dir)).sort()).toEqual(['Fira-Sans-700-italic.woff2', 'Nunito-200-1000.woff2', 'junk.woff2'])
    expect(await listFonts(join(dir, 'missing'))).toEqual([])
  })

  it('writes @font-face rules and finds the families a theme needs', async () => {
    const css = fontFaceCss(await listFonts(dir))
    expect(css).toMatch(
      /@font-face\{font-family:"Nunito";src:url\("\/fonts\/Nunito-200-1000\.woff2\?v=[0-9a-z]+"\) format\("woff2"\);font-weight:200 1000;font-style:normal;font-display:swap\}/,
    )
    expect(css).toContain('font-family:"Fira Sans"')
    expect(
      themeFontFamilies({
        'font-sans': 'Nunito, ui-sans-serif, system-ui',
        'font-display': '"Chewy", cursive',
        'font-mono': 'ui-monospace, monospace',
        'font-serif': 'var(--font-sans)',
        primary: 'red',
      }),
    ).toEqual(['Nunito', 'Chewy'])
  })
})

describe('fileNameFor', () => {
  it('keeps families with non-Latin names apart', async () => {
    const { fileNameFor, FONT_FILE } = await import('../src/fonts')
    const a = fileNameFor({ family: '思源黑体', weight: 400, style: 'normal' } as never)
    const b = fileNameFor({ family: 'Noto Sans 日本語', weight: 400, style: 'normal' } as never)
    expect(a).not.toBe(b)
    expect(a).toMatch(/^font-[0-9a-f]{8}-400\.woff2$/)
    expect(b).toMatch(/^Noto-Sans-[0-9a-f]{8}-400\.woff2$/)
    expect(fileNameFor({ family: 'Nunito', weight: [200, 1000], style: 'normal' } as never)).toBe('Nunito-200-1000.woff2')
    for (const f of [a, b]) expect(FONT_FILE.test(f)).toBe(true)
  })
})

