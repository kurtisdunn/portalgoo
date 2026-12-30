import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  checkPalette,
  importFromText,
  importFromUrl,
  listThemes,
  parseColor,
  parseThemeCss,
  readTheme,
  registryUrlFor,
  saveTheme,
  toHex,
  paletteReports,
} from '../src/theme'

const BUILTIN = join(__dirname, '../../../themes')

describe('parseColor', () => {
  it('reads the common forms', () => {
    expect(toHex(parseColor('#cf7b00')!)).toBe('#cf7b00')
    expect(toHex(parseColor('#fff')!)).toBe('#ffffff')
    expect(toHex(parseColor('oklch(0.66 0.15 65)')!)).toBe('#cf7b00')
    expect(toHex(parseColor('rgb(255 0 0)')!)).toBe('#ff0000')
    expect(toHex(parseColor('hsl(0 100% 50%)')!)).toBe('#ff0000')
    expect(toHex(parseColor('0 100% 50%')!)).toBe('#ff0000')
    expect(parseColor('var(--x)')).toBeNull()
  })
})

describe('checkPalette (same verdicts as the dataviz validator)', () => {
  const rgb = (s: string) => s.split(',').map((h) => parseColor(h)!)
  it("passes a warm palette on dark brown", () => {
    expect(checkPalette(rgb('#cf7b00,#0090b1,#8451c9,#df5e97,#9e9621'), parseColor('#1e150e')!, 'dark').state).toBe(
      'pass',
    )
  })
  it("passes a warm palette on cream", () => {
    expect(checkPalette(rgb('#d77600,#0080a2,#734dbe,#cd4686,#998700'), parseColor('#fffdf8')!, 'light').state).toBe(
      'pass',
    )
  })
  it('fails a palette that is too light for dark mode with close neighbours', () => {
    const r = checkPalette(rgb('#fba537,#00b8d7,#a87eeb,#f383bb,#cac256'), parseColor('#1e150e')!, 'dark')
    expect(r.state).toBe('fail')
    expect(r.checks.find((c) => c.name === 'Lightness band')!.state).toBe('fail')
    expect(r.checks.find((c) => c.name === 'Normal-vision floor')!.state).toBe('fail')
  })
  it('warns on low contrast (Default light)', () => {
    const r = checkPalette(rgb('#2a78d6,#eb6834,#1baf7a,#6250d6,#e87ba4'), parseColor('#ffffff')!, 'light')
    expect(r.state).toBe('warn')
  })
})

describe('parseThemeCss', () => {
  it('keeps only variables, from :root, .dark and @theme', () => {
    const { theme, dropped } = parseThemeCss(`
      /* comment */
      :root { --background: oklch(1 0 0); --primary: #123456; color: red; }
      .dark { --background: oklch(0.1 0 0); }
      @theme inline { --color-background: var(--background); --font-sans: "Inter", sans-serif; --radius: 0.5rem; }
      body { background: url(https://evil.example/x.png); }
      @import url("https://evil.example/a.css");
    `)
    expect(theme.light).toEqual({
      background: 'oklch(1 0 0)',
      primary: '#123456',
      'font-sans': '"Inter", sans-serif',
      radius: '0.5rem',
    })
    expect(theme.dark).toEqual({ background: 'oklch(0.1 0 0)' })
    expect(dropped.join(' ')).toContain('"color" property')
    expect(dropped.join(' ')).toContain('"body" block')
  })
  it('refuses unsafe values', () => {
    const { theme, dropped } = parseThemeCss(':root { --a: url(x.png); --b: expression(alert(1)); --c: red }')
    expect(theme.light).toEqual({ c: 'red' })
    expect(dropped).toHaveLength(2)
  })
  it('cannot break out of the block', () => {
    const { theme } = parseThemeCss(':root { --a: red}body{display:none }')
    expect(theme.light).toEqual({ a: 'red' })
  })
})

describe('library', () => {
  it("lists and reads the built-in and a plugin's theme", async () => {
    const plugins = [
      {
        id: 'harbour',
        name: 'Harbour',
        plugin: 'example-pack',
        path: join(BUILTIN, '../plugins/example-pack/themes/harbour.css'),
      },
    ]
    const dirs = { builtin: BUILTIN, config: '/nonexistent', plugins }
    expect((await listThemes(dirs)).map((t) => `${t.name} (${t.source})`)).toEqual([
      'Default (built-in)',
      'Harbour (plugin)',
    ])
    expect(await readTheme({ builtin: BUILTIN, config: '/nonexistent' }, 'harbour')).toBeNull() // plugin off
    const harbour = await readTheme(dirs, 'harbour')
    expect(harbour!.dark.background).toBe('oklch(0.18 0.025 245)')
    expect(harbour!.light.radius).toBe('0.75rem')
    expect(paletteReports((await readTheme(dirs, 'default'))!).map((r) => r.mode)).toEqual(['light', 'dark'])
    expect(await readTheme(dirs, '../etc/passwd')).toBeNull()
  })

  it('imports pasted CSS and registry JSON, saves, and lists them', async () => {
    const config = await mkdtemp(join(tmpdir(), 'portalgoo-themes-'))
    try {
      const dirs = { builtin: BUILTIN, config }
      const fromCss = await importFromText(
        ':root { --background: #fff; --card: #fff; --chart-1: #2a78d6; --chart-2: #eb6834 }\n.dark { --background: #000 }',
        'Sea Breeze',
      )
      expect(fromCss.theme.id).toBe('sea-breeze')
      await saveTheme(dirs, fromCss.theme)
      const fromJson = await importFromText(
        JSON.stringify({
          name: 'amethyst-haze',
          cssVars: {
            theme: { radius: '0.5rem' },
            light: { background: 'oklch(0.97 0 0)' },
            dark: { background: 'oklch(0.2 0 0)' },
          },
        }),
      )
      expect(fromJson.theme.name).toBe('Amethyst Haze')
      expect(fromJson.theme.light.radius).toBe('0.5rem')
      await saveTheme(dirs, fromJson.theme)
      const list = await listThemes(dirs)
      expect(list.filter((t) => t.source === 'config').map((t) => [t.id, t.name])).toEqual([
        ['amethyst-haze', 'Amethyst Haze'],
        ['sea-breeze', 'Sea Breeze'],
      ])
      expect(await readFile(join(config, 'sea-breeze.css'), 'utf8')).toContain('--chart-2: #eb6834;')
      await expect(saveTheme(dirs, { ...fromCss.theme, id: 'default' })).rejects.toThrow(/built-in/)
    } finally {
      await rm(config, { recursive: true, force: true })
    }
  })

  it('rejects text with no variables', async () => {
    await expect(importFromText('body { color: red }')).rejects.toThrow(/No theme variables/)
  })

  it('maps tweakcn links to the registry', () => {
    expect(registryUrlFor('https://tweakcn.com/themes/abc123').href).toBe('https://tweakcn.com/r/themes/abc123.json')
    expect(registryUrlFor('https://tweakcn.com/editor/theme?theme=amethyst-haze').href).toBe(
      'https://tweakcn.com/r/themes/amethyst-haze.json',
    )
    expect(registryUrlFor('https://tweakcn.com/r/themes/amethyst-haze.json').href).toBe(
      'https://tweakcn.com/r/themes/amethyst-haze.json',
    )
    expect(() => registryUrlFor('http://tweakcn.com/themes/x')).toThrow(/https/)
  })

  it('imports from a URL with a fake fetch', async () => {
    const fake = (async () =>
      new Response(
        JSON.stringify({ name: 'x', cssVars: { light: { background: '#fff' }, dark: {} } }),
      )) as unknown as typeof fetch
    expect((await importFromUrl('https://tweakcn.com/themes/x', undefined, fake)).theme.light.background).toBe('#fff')
  })
})
