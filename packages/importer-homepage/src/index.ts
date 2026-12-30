/**
 * `portalgoo import homepage <dir>` (SPEC.md "Homepage importer"): turns a Homepage config folder into Portalgoo's
 * portalgoo.yaml, integrations.yaml and dashboard.yaml.
 *
 * - Groups and services become groups and tiles. A `widget:` of a known type becomes an integration instance and a
 *   tile showing the same fields (renamed where Portalgoo's names differ).
 * - `{{HOMEPAGE_VAR_X}}` (and `{{HOMEPAGE_FILE_X}}`) become secret references named `x`; the report lists the
 *   `PORTALGOO_SECRET_X` variables that would satisfy them. A secret written out in plain text is never copied: it
 *   becomes a reference to set by hand.
 * - `customapi` widgets become `http-json` instances: URL, headers, JSONPath fields and formats.
 * - Unknown widget types become plain link tiles, listed in the report, as are custom.css and custom.js (not
 *   imported) and anything else that had no equivalent.
 * - The result is checked against Portalgoo's own schemas before it's written, and writing refuses an existing folder.
 */
import { dashboardFile, portalgooFile, integrationsFile } from '@portalgoo/core/config'
import { createRegistry, type IntegrationRegistry } from '@portalgoo/core/integration'
import { builtinIntegrations } from '@portalgoo/integrations'
import { iconPath, integrationIcon } from '@portalgoo/integrations/icons'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { parse, stringify } from 'yaml'

type Obj = Record<string, unknown>

export interface ImportedSecret {
  /** The secret's name in Portalgoo: `plex_token`. */
  name: string
  /** The environment variable that sets it: `PORTALGOO_SECRET_PLEX_TOKEN`. */
  env: string
  /** Integration ids that use it. */
  usedBy: string[]
  /** True when Homepage had the value written out: Portalgoo didn't copy it, so it has to be set by hand. */
  wasPlainText?: boolean
}

export interface ImportResult {
  config: {
    portalgoo: Obj
    integrations: Obj[]
    dashboard: { widgets: Obj[]; groups: { name: string; icon?: string; tiles: Obj[] }[] }
  }
  /** File name to YAML text. */
  files: Record<'portalgoo.yaml' | 'integrations.yaml' | 'dashboard.yaml', string>
  secrets: ImportedSecret[]
  /** Plain-words notes: what wasn't imported, what to check, what to copy. */
  report: string[]
  /** Problems the result has against Portalgoo's schemas (none expected). */
  problems: string[]
}

// ---------------------------------------------------------------------------------------------- mapping tables

/** Homepage field names to Portalgoo's, per widget type. A field missing here keeps its name. */
const FIELD_NAMES: Record<string, Record<string, string>> = {
  prowlarr: {
    numberOfGrabs: 'grabs',
    numberOfQueries: 'queries',
    numberOfFailGrabs: 'failed_grabs',
    numberOfFailQueries: 'failed_queries',
  },
  qbittorrent: { leech: 'leeching', seed: 'seeding' },
  unifi: { lan_users: 'wired_clients', wlan_users: 'wifi_clients' },
  proxmox: { lxc: 'containers', 'resources.cpu': 'cpu', 'resources.mem': 'ram' },
  pihole: { gravity: 'domains' },
  adguard: { latency: 'response' },
}

/** Homepage widget types that are another Portalgoo type, with the options that say which. */
const TYPE_ALIASES: Record<string, { type: string; options: Obj }> = {
  emby: { type: 'jellyfin', options: { server: 'emby' } },
}

/** Homepage widget options to Portalgoo options, per type. `key` is the API key or token. */
const OPTION_NAMES: Record<string, Record<string, string>> = {
  sonarr: { url: 'url', key: 'apiKey' },
  radarr: { url: 'url', key: 'apiKey' },
  prowlarr: { url: 'url', key: 'apiKey' },
  plex: { url: 'url', key: 'token' },
  homeassistant: { url: 'url', key: 'token' },
  gitea: { url: 'url', key: 'token' },
  qbittorrent: { url: 'url', username: 'username', password: 'password' },
  nzbget: { url: 'url', username: 'username', password: 'password' },
  unifi: { url: 'url', username: 'username', password: 'password', site: 'site' },
  proxmox: { url: 'url', username: 'tokenId', password: 'tokenSecret' },
  pihole: { url: 'url', key: 'password' },
  adguard: { url: 'url', username: 'username', password: 'password' },
  jellyfin: { url: 'url', key: 'apiKey' },
  emby: { url: 'url', key: 'apiKey' },
  uptimekuma: { url: 'url', slug: 'slug' },
  truenas: { url: 'url', key: 'apiKey' },
}

/** customapi formats to Portalgoo field formats. */
const FORMATS: Record<string, string> = {
  number: 'number',
  float: 'number',
  percent: 'percent',
  bytes: 'bytes',
  bitrate: 'bitsPerSecond',
  duration: 'duration',
  text: 'text',
}

/** Headers that carry credentials. */
const SECRET_HEADER =
  /^(authorization|proxy-authorization|cookie|x-api-key|api-key|apikey|x-auth-token|x-access-token|token)$|key|token|secret|password/i
/** "Bearer ", "Token ", "Basic " in front of a credential. */
const AUTH_SCHEME = /^(Bearer|Token|Basic|ApiKey|Key)\s+/i
/** Query parameters that carry credentials. */
const SECRET_PARAM = /^(api[_-]?key|apikey|key|token|access[_-]?token|auth|password|pass|secret|x-plex-token)$/i

const SECRET_VAR = /^\{\{\s*HOMEPAGE_(?:VAR|FILE)_([A-Z0-9_]+)\s*\}\}$/
const ANY_VAR = /\{\{\s*HOMEPAGE_(VAR|FILE)_([A-Z0-9_]+)\s*\}\}/g

// ---------------------------------------------------------------------------------------------- helpers

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'item'
const fieldKey = (s: string) => slug(s).replace(/-/g, '_').replace(/^(\d)/, 'f_$1')

/** "inRange.imported" or "items.0.name" to a JSONPath: $.inRange.imported, $.items[0].name. */
export function homepagePathToJsonPath(field: string): string {
  return (
    '$' +
    field
      .split('.')
      .map((p) =>
        /^\d+$/.test(p) ? `[${p}]` : /^[A-Za-z_$][\w$-]*$/.test(p) ? `.${p}` : `['${p.replace(/'/g, "\\'")}']`,
      )
      .join('')
  )
}

/** Material Design names whose Lucide name differs. */
const MDI_TO_LUCIDE: Record<string, string> = {
  home: 'house',
  robot: 'bot',
  'hammer-wrench': 'wrench',
  'tray-arrow-down': 'inbox',
  'book-open-page': 'book-open',
  'play-circle': 'circle-play',
  television: 'tv',
  movie: 'film',
  download: 'download',
  'server-network': 'server',
  lan: 'network',
  'router-wireless': 'router',
  cog: 'settings',
  docker: 'container',
}

/** A Material Design Icons name to the Lucide name it most likely is: mdi-play-circle-outline is circle-play. */
export function guessIcon(icon: string): string | undefined {
  if (!icon.startsWith('mdi-')) return undefined
  const base = icon.slice(4).replace(/(-(outline|variant|box|multiple))+$/g, '')
  return MDI_TO_LUCIDE[base] ?? base
}

const ICON_ALIASES: Record<string, string> = {
  postgresql: 'postgres',
  'home-assistant': 'homeassistant',
  json: 'http-json',
}
/** "postgres.svg" (a dashboard-icons name) to Portalgoo's bundled icon for that app, if it has one. */
function bundledIcon(name: string): string | undefined {
  const base = name.replace(/\.(svg|png|webp)$/, '').toLowerCase()
  const type = ICON_ALIASES[base] ?? base
  return integrationIcon(type) ? iconPath(type) : undefined
}

async function readYaml(dir: string, name: string): Promise<unknown> {
  const p = join(dir, name)
  if (!existsSync(p)) return undefined
  return parse(await readFile(p, 'utf8'))
}

// ---------------------------------------------------------------------------------------------- import

export async function importHomepage(
  dir: string,
  opts: { registry?: IntegrationRegistry } = {},
): Promise<ImportResult> {
  const registry = opts.registry ?? createRegistry(builtinIntegrations)
  if (!existsSync(join(dir, 'services.yaml')) && !existsSync(join(dir, 'settings.yaml')))
    throw new Error(`${dir} doesn't look like a Homepage config folder (no services.yaml or settings.yaml).`)

  const report: string[] = []
  const secrets = new Map<string, ImportedSecret>()
  const integrations: Obj[] = []
  const ids = new Set<string>()
  const unknownTypes: string[] = []
  const copyImages = new Set<string>()
  let guessedIcons = 0
  const iconNames = new Set<string>()
  const remoteIcons = new Set<string>()
  const containerStatus: string[] = []

  const newId = (name: string) => {
    let id = slug(name)
    for (let n = 2; ids.has(id); n++) id = `${slug(name)}-${n}`
    ids.add(id)
    return id
  }

  const useSecret = (name: string, by: string, plain = false) => {
    const s = secrets.get(name) ?? { name, env: `PORTALGOO_SECRET_${name.toUpperCase()}`, usedBy: [] }
    if (!s.usedBy.includes(by)) s.usedBy.push(by)
    if (plain) s.wasPlainText = true
    secrets.set(name, s)
    return { secret: name }
  }

  /** A secret option's value: a HOMEPAGE_VAR becomes a reference; plain text is never copied. */
  const secretValue = (v: unknown, id: string, option: string) => {
    const m = typeof v === 'string' ? SECRET_VAR.exec(v.trim()) : null
    if (m) return useSecret(m[1]!.toLowerCase(), id)
    return useSecret(`${id.replace(/-/g, '_')}_${option.toLowerCase()}`, id, true)
  }

  /** A plain option's value: HOMEPAGE_VARs inside become ${HOMEPAGE_VAR_X} environment references. */
  const plainValue = (v: unknown, where: string) => {
    if (typeof v !== 'string' || !ANY_VAR.test(v)) return v
    ANY_VAR.lastIndex = 0
    report.push(`${where} uses a Homepage variable; it now reads the environment variable of the same name.`)
    return v.replace(ANY_VAR, (_, kind: string, name: string) => `\${HOMEPAGE_${kind}_${name}}`)
  }

  const iconFor = (icon: unknown, hasIntegration: boolean): string | undefined => {
    if (typeof icon !== 'string' || !icon) return undefined
    if (icon.startsWith('mdi-')) {
      guessedIcons++
      return guessIcon(icon)
    }
    if (icon.startsWith('si-')) return undefined
    if (/^https?:\/\//i.test(icon)) {
      // Nothing is downloaded, and the page's CSP only loads images from Portalgoo: a known app's icon maps to the
      // bundled one, anything else is left out and reported.
      if (hasIntegration) return undefined
      const file = basename(new URL(icon).pathname)
      const bundled = bundledIcon(file)
      if (!bundled) remoteIcons.add(icon)
      return bundled
    }
    if (icon.startsWith('/')) {
      if (hasIntegration) return undefined
      copyImages.add(icon)
      return basename(icon)
    }
    // A dashboard-icons name ("sonarr.svg"): the integration brings its own icon; Portalgoo may bundle the same one.
    if (hasIntegration) return undefined
    const bundled = bundledIcon(icon)
    if (bundled) return bundled
    iconNames.add(icon)
    return undefined
  }

  // ------------------------------------------------------------------ settings.yaml

  const settings = ((await readYaml(dir, 'settings.yaml')) ?? {}) as Obj
  const portalgoo: Obj = {}
  if (typeof settings.title === 'string') portalgoo.title = settings.title
  if (typeof settings.description === 'string') portalgoo.description = settings.description
  if (typeof settings.maxGroupColumns === 'number')
    portalgoo.maxColumns = Math.min(8, Math.max(1, Math.round(settings.maxGroupColumns)))
  if (settings.theme === 'dark' || settings.theme === 'light') portalgoo.colorScheme = settings.theme
  if (typeof settings.favicon === 'string' && /^https?:\/\//i.test(settings.favicon))
    report.push(
      `settings.yaml: the favicon is on another site (${settings.favicon}); not imported. Save it in assets/ and set icon: in portalgoo.yaml.`,
    )
  if (typeof settings.favicon === 'string' && settings.favicon.startsWith('/')) {
    copyImages.add(settings.favicon)
    portalgoo.icon = basename(settings.favicon)
  }
  portalgoo.plugins = []
  const layout = isObj(settings.layout) ? settings.layout : {}
  const skipped = Object.keys(settings).filter(
    (k) => !['title', 'description', 'maxGroupColumns', 'theme', 'favicon', 'layout'].includes(k),
  )
  if (skipped.length) report.push(`settings.yaml: not carried over (no equivalent): ${skipped.join(', ')}.`)

  // ------------------------------------------------------------------ services.yaml

  const services = ((await readYaml(dir, 'services.yaml')) ?? []) as unknown[]
  const groups: ImportResult['config']['dashboard']['groups'] = []
  for (const g of Array.isArray(services) ? services : []) {
    if (!isObj(g)) continue
    for (const [groupName, list] of Object.entries(g)) {
      const groupLayout = isObj(layout[groupName]) ? (layout[groupName] as Obj) : {}
      const gi = iconFor(groupLayout.icon, false)
      const group: (typeof groups)[number] = gi
        ? { name: groupName, icon: gi, tiles: [] }
        : { name: groupName, tiles: [] }
      for (const entry of Array.isArray(list) ? list : []) {
        if (!isObj(entry)) continue
        for (const [serviceName, raw] of Object.entries(entry)) {
          if (!isObj(raw)) continue
          group.tiles.push(importService(serviceName, raw, groupName))
        }
      }
      groups.push(group)
    }
  }

  function importService(name: string, s: Obj, groupName: string): Obj {
    const where = `"${name}" (${groupName})`
    const tile: Obj = {}
    const href = typeof s.href === 'string' ? s.href : undefined
    const description = typeof s.description === 'string' ? s.description : undefined
    const check =
      typeof s.siteMonitor === 'string'
        ? { http: s.siteMonitor }
        : typeof s.ping === 'string'
          ? { ping: s.ping }
          : undefined
    if (s.server && s.container) containerStatus.push(name)

    const w = isObj(s.widget) ? s.widget : undefined
    const type = typeof w?.type === 'string' ? w.type : undefined
    let integration: Obj | undefined
    let fields: string[] | undefined

    if (w && type === 'customapi') ({ integration, fields } = customApi(name, w, where))
    else if (w && type && OPTION_NAMES[type] && registry.has(TYPE_ALIASES[type]?.type ?? type))
      ({ integration, fields } = knownWidget(name, type, w, where))
    else if (w && type) {
      unknownTypes.push(`${where}: ${type}`)
    }

    if (integration) {
      tile.integration = integration.id
      if (check)
        report.push(
          `${where}: its ${Object.keys(check)[0]} check was dropped; the integration's status takes its place.`,
        )
    } else {
      tile.name = name
      if (check) tile.check = check
    }
    if (href) tile.href = href
    // A named integration brings its own icon; a generic one (http-json) or a link tile keeps Homepage's.
    const icon = iconFor(s.icon, !!integration && integration.type !== 'http-json')
    if (icon) tile.icon = icon
    if (description) tile.description = description
    if (fields?.length) tile.fields = fields.slice(0, 4)
    return tile
  }

  function knownWidget(name: string, homepageType: string, w: Obj, where: string) {
    const alias = TYPE_ALIASES[homepageType]
    const type = alias?.type ?? homepageType
    const def = registry.require(type)
    const id = newId(name)
    const inst: Obj = { id, type, ...alias?.options }
    if (name !== def.name) inst.name = name
    for (const [from, to] of Object.entries(OPTION_NAMES[homepageType]!)) {
      if (w[from] === undefined) continue
      inst[to] = (def.secrets as string[]).includes(to) ? secretValue(w[from], id, to) : plainValue(w[from], where)
    }
    if (type === 'unifi' && typeof inst.url === 'string' && /^https:\/\/\d+\.\d+\.\d+\.\d+/.test(inst.url)) {
      inst.verifyTls = false
      report.push(
        `${where}: UniFi at an IP address usually has a self-signed certificate, so verifyTls is off. Turn it on if the certificate is real.`,
      )
    }
    if (type === 'pihole' && String(w.version ?? '6') !== '6')
      report.push(
        `${where}: Portalgoo reads Pi-hole 6's API only; this widget was set up for Pi-hole ${String(w.version)}. Give it an app password once Pi-hole is on version 6.`,
      )
    if ((type === 'proxmox' || type === 'truenas') && typeof inst.url === 'string' && /^https:\/\/\d+\.\d+\.\d+\.\d+/.test(inst.url)) {
      inst.verifyTls = false
      report.push(
        `${where}: ${def.name} at an IP address usually has a self-signed certificate, so verifyTls is off. Turn it on if the certificate is real.`,
      )
    }
    if (type === 'truenas' && w.key === undefined && w.username !== undefined)
      report.push(`${where}: Portalgoo signs in to TrueNAS with an API key, not a username and password. Add one in Settings > Apps.`)
    if (type === 'homeassistant' && Array.isArray(w.custom))
      report.push(
        `${where}: Home Assistant's custom templates aren't imported; the tile shows people home, lights on, automations on and updates.`,
      )
    const rename = FIELD_NAMES[type] ?? {}
    let fields: string[] | undefined
    if (Array.isArray(w.fields)) {
      fields = []
      const dropped: string[] = []
      for (const f of w.fields.map(String)) {
        const k = rename[f] ?? f
        if (k in def.fields) fields.push(k)
        else dropped.push(f)
      }
      if (dropped.length)
        report.push(`${where}: ${def.name} has no field ${dropped.map((d) => `"${d}"`).join(', ')}; left out.`)
      if (fields.length > 4) report.push(`${where}: a tile shows up to four fields; kept the first four.`)
      if (!fields.length) fields = undefined
    }
    integrations.push(inst)
    return { integration: inst, fields }
  }

  function customApi(name: string, w: Obj, where: string) {
    const id = newId(name)
    const inst: Obj = { id, type: 'http-json', name, url: plainValue(w.url, where) }
    if (typeof w.method === 'string' && w.method.toUpperCase() === 'POST') inst.method = 'POST'
    if (w.requestBody !== undefined)
      inst.body = typeof w.requestBody === 'string' ? w.requestBody : JSON.stringify(w.requestBody)
    const headers: Record<string, string> = {}
    for (const [h, v] of Object.entries(isObj(w.headers) ? w.headers : {})) {
      const text = String(v)
      ANY_VAR.lastIndex = 0
      const m = ANY_VAR.exec(text)
      ANY_VAR.lastIndex = 0
      const secretHeader = !!m || SECRET_HEADER.test(h)
      if (!secretHeader) {
        headers[h] = text
        continue
      }
      // A secret in a header: a HOMEPAGE_VAR becomes a reference to it; a value written out in plain text becomes a
      // reference to set by hand. The value itself is never copied.
      const ref = m ? m[2]!.toLowerCase() : `${id.replace(/-/g, '_')}_${fieldKey(h)}`
      if (inst.apiKey) {
        useSecret(ref, id, !m)
        report.push(
          `${where}: the ${h} header holds a second secret, and http-json takes one secret header. Not imported.`,
        )
        continue
      }
      inst.apiKey = useSecret(ref, id, !m)
      inst.apiKeyHeader = h
      const prefix = m ? text.slice(0, m.index) : (AUTH_SCHEME.exec(text)?.[0] ?? '')
      if (prefix) inst.apiKeyPrefix = prefix
      if (m && text.slice(m.index + m[0].length))
        report.push(`${where}: text after the secret in the ${h} header was dropped.`)
      if (!m)
        report.push(
          `${where}: the ${h} header had its secret written out; it's now the secret "${ref}", to set by hand.`,
        )
    }
    // Secrets in the URL's query string (?apikey=...) are dropped: Portalgoo keeps secrets out of URLs.
    if (typeof inst.url === 'string') {
      try {
        const u = new URL(inst.url.replace(/\$\{[^}]+\}/g, 'x'))
        const dropped = [...u.searchParams.keys()].filter((k) => SECRET_PARAM.test(k))
        if (dropped.length) {
          const url = new URL(inst.url)
          for (const k of dropped) url.searchParams.delete(k)
          inst.url = url.toString()
          report.push(
            `${where}: the URL carried ${dropped.join(', ')} in its query string; removed (Portalgoo keeps secrets out of URLs). Send it as a header instead.`,
          )
        }
      } catch {
        /* a URL with variables in the host; left as it is */
      }
    }
    if (Object.keys(headers).length) inst.headers = headers
    const fieldDefs: Record<string, Obj> = {}
    const notes = new Set<string>()
    for (const m of Array.isArray(w.mappings) ? w.mappings : []) {
      if (!isObj(m) || typeof m.field !== 'string') continue
      const label = typeof m.label === 'string' ? m.label : m.field
      let key = fieldKey(label)
      for (let n = 2; key in fieldDefs; n++) key = `${fieldKey(label)}_${n}`
      const fmt = typeof m.format === 'string' ? m.format : 'text'
      let format = FORMATS[fmt]
      if (!format) {
        format = 'text'
        notes.add(`format "${fmt}" is shown as text`)
      }
      const def: Obj = { path: homepagePathToJsonPath(m.field), label }
      if (format !== 'number') def.format = format
      if (typeof m.suffix === 'string' && format === 'number') def.unit = m.suffix.trim()
      for (const k of ['remap', 'scale', 'prefix', 'additionalField'])
        if (m[k] !== undefined) notes.add(`"${k}" on ${label} isn't supported`)
      fieldDefs[key] = def
    }
    if (!Object.keys(fieldDefs).length) {
      report.push(`${where}: a customapi widget without mappings; imported as a link tile.`)
      ids.delete(id)
      return { integration: undefined, fields: undefined }
    }
    inst.fields = fieldDefs
    if (notes.size) report.push(`${where}: ${[...notes].join('; ')}.`)
    integrations.push(inst)
    return {
      integration: inst,
      fields: Object.keys(fieldDefs).length > 4 ? Object.keys(fieldDefs).slice(0, 4) : undefined,
    }
  }

  // ------------------------------------------------------------------ docker.yaml, widgets.yaml, bookmarks.yaml

  const docker = await readYaml(dir, 'docker.yaml')
  for (const [name, d] of Object.entries(isObj(docker) ? docker : {})) {
    if (!isObj(d)) continue
    const url =
      typeof d.socket === 'string'
        ? `unix://${d.socket}`
        : typeof d.host === 'string'
          ? `${d.protocol === 'https' ? 'https' : 'http'}://${d.host}:${d.port ?? 2375}`
          : undefined
    if (!url) continue
    integrations.push({ id: newId(`docker-${name}`), type: 'docker', url })
    report.push(
      `docker.yaml: "${name}" became the docker integration "docker-${slug(name)}". Add a tile for it if you want one.`,
    )
  }

  const widgets = await readYaml(dir, 'widgets.yaml')
  for (const w of Array.isArray(widgets) ? widgets : []) {
    const type = isObj(w) ? Object.keys(w)[0] : undefined
    if (!type) continue
    if (type === 'datetime') report.push("widgets.yaml: datetime isn't needed; the header shows the date.")
    else if (type === 'resources')
      report.push("widgets.yaml: resources isn't imported; install the host agent and add the fleet widget.")
    else report.push(`widgets.yaml: the ${type} widget has no Portalgoo equivalent; not imported.`)
  }

  const bookmarks = await readYaml(dir, 'bookmarks.yaml')
  for (const g of Array.isArray(bookmarks) ? bookmarks : []) {
    if (!isObj(g)) continue
    for (const [groupName, list] of Object.entries(g)) {
      const tiles: Obj[] = []
      for (const entry of Array.isArray(list) ? list : [])
        for (const [name, v] of Object.entries(isObj(entry) ? entry : {})) {
          const b = Array.isArray(v) ? v[0] : v
          if (isObj(b) && typeof b.href === 'string') tiles.push({ name, href: b.href })
        }
      if (tiles.length) groups.push({ name: groupName, tiles })
    }
  }

  if (containerStatus.length)
    report.push(
      `Homepage's container status (server/container) isn't imported for ${containerStatus.join(', ')}; the docker integration and the host agent cover containers.`,
    )
  const listing = await readdir(dir).catch(() => [] as string[])
  const custom = ['custom.css', 'custom.js'].filter((f) => listing.includes(f))
  if (custom.length)
    report.push(
      `${custom.join(' and ')} ${custom.length > 1 ? "aren't" : "isn't"} imported. Portalgoo themes come from tweakcn (Settings > Theme), and there's no custom script.`,
    )
  if (unknownTypes.length)
    report.push(`Widget types Portalgoo has no integration for, imported as link tiles: ${unknownTypes.join('; ')}.`)
  if (guessedIcons)
    report.push(`${guessedIcons} Material Design icons were guessed as Lucide names; check them on the dashboard.`)
  if (iconNames.size)
    report.push(
      `Icons from Homepage's icon set aren't bundled; put an image in assets/ and set icon: ${[...iconNames].join(', ')}.`,
    )
  if (remoteIcons.size)
    report.push(
      `Icons from other sites were left out (Portalgoo downloads nothing, and the page only shows its own images): ${[...remoteIcons].join(', ')}. Save them in assets/ and set icon: to the file name.`,
    )
  if (copyImages.size)
    report.push(
      `Copy these images from Homepage's public folder into the config's assets/ folder: ${[...copyImages].join(', ')}.`,
    )
  const plain = [...secrets.values()].filter((s) => s.wasPlainText)
  if (plain.length)
    report.push(
      `Secrets written out in plain text in Homepage weren't copied; set them by hand: ${plain.map((s) => s.name).join(', ')}.`,
    )

  // ------------------------------------------------------------------ check and write out

  const config = { portalgoo, integrations, dashboard: { widgets: [] as Obj[], groups } }
  const problems: string[] = []
  const check = (
    name: string,
    schema: {
      safeParse: (v: unknown) => { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }
    },
    v: unknown,
  ) => {
    const r = schema.safeParse(v)
    if (!r.success) for (const i of r.error!.issues) problems.push(`${name}: ${i.path.join('.')}: ${i.message}`)
  }
  check('portalgoo.yaml', portalgooFile, portalgoo)
  check('integrations.yaml', integrationsFile, { integrations })
  check('dashboard.yaml', dashboardFile, config.dashboard)
  for (const inst of integrations) {
    const p = registry.parseInstance(inst as never)
    if (!p.ok) problems.push(`integrations.yaml, "${String(inst.id)}": ${p.problems.join('; ')}`)
  }

  const header = (what: string) => `# Imported from Homepage (${basename(dir)}) by portalgoo import homepage. ${what}\n`
  const y = (v: unknown) => stringify(v, { lineWidth: 0 })
  const secretList = [...secrets.values()]
  return {
    config,
    files: {
      'portalgoo.yaml': header('Site settings.') + y(portalgoo),
      'integrations.yaml':
        header(
          secretList.length
            ? `Set these secrets in Settings > Keys and passwords or the environment: ${secretList.map((s) => s.env).join(', ')}.`
            : 'No secrets needed.',
        ) + y({ integrations }),
      'dashboard.yaml': header("Groups and tiles, in Homepage's order.") + y(config.dashboard),
    },
    secrets: secretList,
    report,
    problems,
  }
}

/** Writes the files into a new folder; refuses one that exists and isn't empty. Returns the paths written. */
export async function writeImport(result: ImportResult, outDir: string): Promise<string[]> {
  if (existsSync(outDir) && (await readdir(outDir)).length)
    throw new Error(`${outDir} already exists and isn't empty. Portalgoo never overwrites a config; choose a new folder.`)
  await mkdir(outDir, { recursive: true })
  const written: string[] = []
  for (const [name, text] of Object.entries(result.files)) {
    const p = join(outDir, name)
    await writeFile(p, text, { flag: 'wx' })
    written.push(p)
  }
  return written
}

/** The report as printed by the CLI. */
export function formatReport(r: ImportResult): string {
  const tiles = r.config.dashboard.groups.reduce((n, g) => n + g.tiles.length, 0)
  const lines = [
    `Imported ${r.config.dashboard.groups.length} groups, ${tiles} tiles and ${r.config.integrations.length} integrations.`,
  ]
  if (r.secrets.length) {
    lines.push('', 'Secrets to set (Settings > Keys and passwords, or these environment variables):')
    for (const s of r.secrets)
      lines.push(
        `  ${s.env}${s.wasPlainText ? '  (was plain text in Homepage; not copied)' : ''}  used by ${s.usedBy.join(', ')}`,
      )
  }
  if (r.report.length) lines.push('', 'Notes:', ...r.report.map((n) => `  - ${n}`))
  if (r.problems.length)
    lines.push('', 'Problems with the result (please report these):', ...r.problems.map((p) => `  - ${p}`))
  return lines.join('\n')
}
