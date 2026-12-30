import { PageHeader } from '../page-header'
import { listFonts, themeFontFamilies } from '@portalgoo/core/fonts'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { fontsDir } from '@/lib/server/fonts'
import { runtime } from '@/lib/server/runtime'
import { requirePage } from '@/lib/server/session'
import { activeTheme, googleFontsFor } from '@/lib/server/theme'
import { RemoveFontButton, UploadFontForm } from './font-controls'

export const metadata = { title: 'Fonts' }

const weightLabel = (w: number | [number, number]) => (Array.isArray(w) ? `${w[0]} to ${w[1]} (variable)` : String(w))
const size = (b: number) => (b < 1024 * 1024 ? `${Math.round(b / 1024)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`)

export default async function FontsSettingsPage() {
  await requirePage('admin', '/settings/fonts')
  const rt = await runtime()
  const [fonts, theme] = await Promise.all([listFonts(await fontsDir()), activeTheme()])
  const { writable } = rt.config.current
  const installed = new Set(fonts.map((f) => f.family.toLowerCase()))
  const needed = theme ? themeFontFamilies({ ...theme.light, ...theme.dark }) : []
  const google = await googleFontsFor(theme)
  const fromGoogle = (f: string) => !!google?.includes(`family=${encodeURIComponent(f).replace(/%20/g, '+')}`)
  const status = (f: string) =>
    installed.has(f.toLowerCase()) ? 'installed' : fromGoogle(f) ? 'from Google Fonts' : 'not found'
  return (
    <div className="space-y-6">
      <PageHeader title="Fonts">
        The theme picks its fonts, and Portalgoo loads them from Google Fonts. Upload a WOFF2 file to use a font Google
        doesn&apos;t have, or to keep everything on your own network.
      </PageHeader>
      {!writable && (
        <Alert>
          <AlertDescription>
            The config folder ({rt.env.configDir}) is read-only. Put .woff2 files in its fonts folder instead.
          </AlertDescription>
        </Alert>
      )}
      {needed.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Fonts the theme uses</CardTitle>
            <CardDescription>
              {theme?.name} names these. A font that isn&apos;t uploaded or on Google Fonts falls back to the system font.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-wrap gap-2">
              {needed.map((f) => (
                <li key={f}>
                  <Badge variant={status(f) === 'not found' ? 'outline' : 'secondary'}>
                    {f}: {status(f)}
                  </Badge>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader>
          <CardTitle>Installed</CardTitle>
          <CardDescription>
            Portalgoo reads the family, weight and style from each file. A file for the same family, weight and style
            replaces the old one.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {fonts.length === 0 ? (
            <p className="text-muted-foreground text-sm">No fonts uploaded yet.</p>
          ) : (
            <ul className="divide-y rounded-md border">
              {fonts.map((f) => (
                <li key={f.file} className="flex flex-wrap items-center justify-between gap-3 p-3">
                  <div className="min-w-0">
                    <p className="truncate text-lg" style={{ fontFamily: `"${f.family}"`, fontStyle: f.style }}>
                      {f.family}
                    </p>
                    <p className="text-muted-foreground text-xs">
                      Weight {weightLabel(f.weight)}
                      {f.style === 'italic' ? ', italic' : ''} · {size(f.bytes)} · fonts/{f.file}
                    </p>
                  </div>
                  {writable && <RemoveFontButton file={f.file} family={f.family} />}
                </li>
              ))}
            </ul>
          )}
          <UploadFontForm disabled={!writable} />
        </CardContent>
      </Card>
    </div>
  )
}
