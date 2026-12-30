import { afterEach, describe, expect, it, vi } from 'vitest'
import { googleCatalog, googleFontsUrl, parseGoogleCatalog, resetGoogleCatalog } from '../src/fonts/google'

const META =
  ")]}'\n" +
  JSON.stringify({
    familyMetadataList: [
      { family: 'Outfit', fonts: { 100: {}, 400: {}, 900: {} } },
      { family: 'Lora', fonts: { 400: {}, 700: {}, '400i': {}, '700i': {} } },
      { family: 'Chewy', fonts: { 400: {} } },
      { family: 'Geist Mono', fonts: { 400: {}, 700: {} } },
    ],
  })

describe('Google Fonts', () => {
  afterEach(() => resetGoogleCatalog())

  it('asks only for the weights and styles each family has', () => {
    const catalog = parseGoogleCatalog(META)
    expect(googleFontsUrl(['Outfit', 'geist mono', 'Lora', 'Chewy', 'Not A Font'], catalog)).toBe(
      'https://fonts.googleapis.com/css2?family=Outfit:wght@100;400;900&family=Geist+Mono:wght@400;700' +
        '&family=Lora:ital,wght@0,400;0,700;1,400;1,700&family=Chewy&display=swap',
    )
    expect(googleFontsUrl(['Not A Font'], catalog)).toBeNull()
    expect(googleFontsUrl([], catalog)).toBeNull()
  })

  it('fetches the list once and keeps the last good one when Google is unreachable', async () => {
    const ok = vi.fn(async () => new Response(META))
    expect((await googleCatalog(ok as never))?.get('outfit')?.family).toBe('Outfit')
    await googleCatalog(ok as never)
    expect(ok).toHaveBeenCalledTimes(1)
    resetGoogleCatalog()
    const down = vi.fn(async () => new Response('', { status: 503 }))
    expect(await googleCatalog(down as never)).toBeNull()
    expect(await googleCatalog(down as never)).toBeNull()
    expect(down).toHaveBeenCalledTimes(1) // waits before trying again
  })
})
