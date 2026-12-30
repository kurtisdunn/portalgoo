# Themes and fonts

## How themes work

A theme is a set of CSS custom properties in the format [tweakcn](https://tweakcn.com) exports: `:root { ... }` for light, `.dark { ... }` for dark, with shadcn's names (`--background`, `--foreground`, `--primary`, `--card`, `--chart-1` to `--chart-5`, `--font-sans`, `--radius` and so on).

Portalgoo adds a few of its own, each with a default derived from the theme when it's missing:

| Variable | Used for | Default |
|---|---|---|
| `--status-up` | Up | green |
| `--status-warn` | Needs a look | amber |
| `--status-down` | Down | the theme's `--destructive` |
| `--status-asleep` | Asleep, unknown | the theme's `--muted-foreground` |
| `--font-display` | Headings | the theme's `--font-sans` |

The status colours mean something everywhere in Portalgoo, so charts never use them: chart series take `--chart-1` to `--chart-5`, in that order.

Light or dark follows each person's device unless they pick one with the switch in the header (kept per browser). `colorScheme` in `portalgoo.yaml` sets the default.

**Default** is built in (shadcn's neutral, with a checked chart palette). Plugins can bring their own: **Harbour** comes with the bundled `example-pack` plugin and shows up in Settings > Theme when `plugins: [example-pack]` is in portalgoo.yaml.

## Adding a theme

Settings > Theme > Add a theme, then either:

- **Paste CSS:** design a theme at tweakcn.com, open its code panel, copy the CSS and paste it.
- **Paste a link:** a tweakcn theme page or registry link, like `https://tweakcn.com/r/themes/<id>`. Portalgoo fetches it once; nothing is fetched from tweakcn when people view the dashboard.

Portalgoo keeps only custom properties inside `:root`, `.dark` and `@theme inline`, and drops everything else (other selectors, `@import`, remote `url()`), listing what it dropped. The theme is saved as `themes/<name>.css` in the config folder, so you can also copy CSS files there by hand.

Pick **Use this theme** to switch. Everyone sees the change at once.

## The palette check

Every theme card shows whether its chart colours are easy to tell apart, in light and in dark. The checks are the same as the dataviz validator Portalgoo's own palettes were made with:

| Check | Passes when |
|---|---|
| Lightness | Every colour sits in a band (OKLCH lightness 0.43 to 0.77 on light, 0.48 to 0.67 on dark) |
| Chroma | Every colour is saturated enough to read as a colour (chroma 0.1 or more) |
| Colour-blind separation | Neighbouring series stay apart under protanopia and deuteranopia simulation (8 or more, 6 at the least) |
| Normal vision | Neighbouring series are clearly different (15 or more) |
| Contrast | Each colour has 3:1 contrast or better against the card background |

A failed check doesn't stop you using the theme; it tells you which series could be confused. Charts also offer a table view and direct labels, which help when contrast is low.

## Fonts

A theme's fonts load from Google Fonts unless you've uploaded them. A theme with `--font-sans: Outfit, sans-serif` works as soon as it's saved: Portalgoo asks Google for Outfit in every weight Google has, and the browser downloads it from `fonts.gstatic.com`. Fonts Google doesn't have fall back to the system font.

Upload a font when you want Portalgoo to serve it itself (no requests to Google for that family) or when Google doesn't have it:

1. Get the font as WOFF2, ideally a Latin subset (for example from google-webfonts-helper or the font's own release).
2. Settings > Fonts > choose the files > Upload. Up to 2 MB each.

Portalgoo reads each file's family, weight (a range for variable fonts) and style from the font itself, and refuses anything that isn't a valid WOFF2. Files are stored in the config folder's `fonts/` and named after the font (`Nunito-200-1000.woff2`); uploading the same family, weight and style again replaces the old file. Every installed font is declared with `@font-face`, and browsers download only the fonts a theme actually uses.

Settings > Fonts also lists the fonts the active theme names and where each comes from: installed, from Google Fonts, or not found.
