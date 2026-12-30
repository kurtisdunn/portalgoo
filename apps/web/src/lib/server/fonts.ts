import 'server-only'
import { fontFaceCss as faces, listFonts } from '@portalgoo/core/fonts'
import { join } from 'node:path'
import { runtime } from './runtime'

/** Uploaded fonts live in the config folder (SPEC.md, Settings > Fonts). */
export async function fontsDir(): Promise<string> {
  return join(/*turbopackIgnore: true*/ (await runtime()).env.configDir, 'fonts')
}

/** @font-face rules for every uploaded font; the browser only downloads the ones a theme uses. */
export async function fontFaceCss(): Promise<string> {
  return faces(await listFonts(await fontsDir()))
}
