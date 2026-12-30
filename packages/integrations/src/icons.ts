/**
 * Icons for the built-in integrations, bundled as SVG text (src/icons.generated.ts) and served by the web app at
 * ICON_PATH/<type>.svg. A definition's `icon` is that path, which the tile's ConfigIcon shows as an image.
 */
import { INTEGRATION_ICONS } from './icons.generated'

export const ICON_PATH = '/icons/integrations'
export const iconPath = (type: string) => `${ICON_PATH}/${type}.svg`

/** The SVG for a type, or undefined. */
export const integrationIcon = (type: string): string | undefined =>
  Object.hasOwn(INTEGRATION_ICONS, type) ? INTEGRATION_ICONS[type] : undefined

export { INTEGRATION_ICONS }
