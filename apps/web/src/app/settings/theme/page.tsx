import { PageHeader } from '../page-header'
import { listThemes, paletteReports, readTheme } from '@portalgoo/core/theme'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { runtime } from '@/lib/server/runtime'
import { requirePage } from '@/lib/server/session'
import { EXTENSION_DEFAULTS, googleFontsFor } from '@/lib/server/theme'
import { ThemeGallery, type GalleryTheme } from './theme-gallery'

export const metadata = { title: 'Theme' }

export default async function ThemeSettingsPage() {
  await requirePage('admin', '/settings/theme')
  const rt = await runtime()
  const { config, writable } = rt.config.current
  const active = config?.settings.theme ?? 'default'
  const entries = await listThemes(rt.themeDirs)
  const loaded = (
    await Promise.all(entries.map(async (e) => ({ entry: e, theme: await readTheme(rt.themeDirs, e.id) })))
  ).filter((t) => t.theme)
  // Each card is drawn in its own fonts: the Google Fonts stylesheet for each theme's fonts that aren't installed.
  const fontLinks = [
    ...new Set((await Promise.all(loaded.map(({ theme }) => googleFontsFor(theme)))).filter((u): u is string => !!u)),
  ]
  const themes: GalleryTheme[] = loaded.map(({ entry, theme }) => {
    const light = { ...EXTENSION_DEFAULTS.light, ...theme!.light }
    const dark = { ...light, ...EXTENSION_DEFAULTS.dark, ...theme!.dark }
    return {
      id: entry.id,
      name: entry.name,
      origin:
        entry.source === 'built-in'
          ? 'Built in'
          : entry.source === 'plugin'
            ? `From the ${entry.plugin} plugin`
            : 'Added from tweakcn',
      file: entry.source === 'config' ? `themes/${entry.id}.css` : undefined,
      removable: entry.source === 'config',
      light,
      dark,
      reports: paletteReports(theme!),
    }
  })
  // Active theme first, then the rest as listed.
  themes.sort((a, b) => (a.id === active ? -1 : b.id === active ? 1 : 0))
  return (
    <div>
      {fontLinks.map((href) => (
        <link key={href} rel="stylesheet" href={href} precedence="theme-fonts" />
      ))}
      <PageHeader title="Theme">
        Colours, fonts and corners for everyone who opens Portalgoo. Light or dark is still each person&apos;s own choice,
        from the button in the header.
      </PageHeader>
      {!writable && (
        <Alert className="mb-6">
          <AlertDescription>
            The config folder ({rt.env.configDir}) is read-only, so themes can only be changed in the files.
          </AlertDescription>
        </Alert>
      )}
      <ThemeGallery themes={themes} active={active} writable={writable} />
    </div>
  )
}
