import { describe, expect, it } from 'vitest'
import { builtinIntegrations } from './index'
import { iconPath, integrationIcon, INTEGRATION_ICONS } from './icons'
// @ts-expect-error: a plain .mjs script without types
import { iconsFromFiles } from '../scripts/build-icons.mjs'

describe('integration icons', () => {
  it('every built-in has a bundled SVG and points at it', () => {
    for (const d of builtinIntegrations) {
      expect(d.icon, d.type).toBe(iconPath(d.type))
      const svg = integrationIcon(d.type)
      expect(svg, d.type).toMatch(/^<svg [^>]*viewBox="0 0 24 24"[^>]*fill="#[0-9A-F]{6}"/i)
      expect(svg).not.toMatch(/<script|on\w+=/i)
    }
  })

  it('the generated module matches the icon files (run pnpm --filter @portalgoo/integrations icons)', () => {
    expect(INTEGRATION_ICONS).toEqual(iconsFromFiles())
  })

  it('unknown types have no icon', () => {
    expect(integrationIcon('nope')).toBeUndefined()
    expect(integrationIcon('constructor')).toBeUndefined()
  })
})
