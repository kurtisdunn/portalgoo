/** The setup wizard's steps and choices, shared by its server actions and its page. */
export const STEPS = ['basics', 'import', 'machines', 'apps', 'health', 'alerts', 'done'] as const
export type Step = (typeof STEPS)[number]

export const IMPORT_FILES = ['services.yaml', 'widgets.yaml', 'bookmarks.yaml', 'settings.yaml'] as const
export type ImportFiles = Partial<Record<(typeof IMPORT_FILES)[number], string>>

export const HEALTH_CARDS = ['services', 'backups', 'power', 'mounts'] as const

export const STARTER_RULES = [
  { id: 'disk-full', name: 'Disk nearly full', metric: 'disk', above: 90, for: '10m' },
  { id: 'host-silent', name: 'Machine not responding', host: 'silent', for: '5m', urgent: true },
  { id: 'app-down', name: 'App down', service: 'down', for: '3m' },
  { id: 'backups', name: 'Backups failing', health: 'backups' },
] as const
