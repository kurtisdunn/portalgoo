import { watch, type FSWatcher } from 'chokidar'
import { access, constants } from 'node:fs/promises'
import { formatProblem, loadConfig, type ConfigProblem, type FileInfo } from './load'
import type { FileName, PortalgooConfig } from './schema'

export interface ConfigState {
  /** The config in use: the last one that loaded without problems. Null only before the first good load. */
  config: PortalgooConfig | null
  files: Record<FileName, FileInfo> | null
  /** Problems with the files on disk right now. Non-empty means `config` is an older, working version. */
  problems: ConfigProblem[]
  loadedAt: number
  writable: boolean
}

type Logger = { info: (msg: string) => void; warn: (msg: string) => void }
const consoleLogger: Logger = { info: (m) => console.log(m), warn: (m) => console.warn(m) }

/**
 * Holds the current config for a process, reloads it when files change, and keeps the last good version when a
 * change breaks something. Logs a problem once when it appears, and once when it's fixed (the write budget:
 * state changes, not states).
 */
export class ConfigStore {
  private state: ConfigState = { config: null, files: null, problems: [], loadedAt: 0, writable: false }
  private watcher: FSWatcher | null = null
  private timer: NodeJS.Timeout | null = null
  private listeners = new Set<(s: ConfigState) => void>()
  private lastProblemKey = ''

  constructor(
    readonly dir: string,
    private readonly env: Record<string, string | undefined> = process.env,
    private readonly log: Logger = consoleLogger,
  ) {}

  get current(): ConfigState {
    return this.state
  }

  async reload(): Promise<ConfigState> {
    const result = await loadConfig(this.dir, this.env)
    const writable = await access(this.dir, constants.W_OK).then(() => true, () => false)
    if (result.ok) {
      if (this.lastProblemKey) this.log.info('Config problems fixed; using the new config.')
      this.lastProblemKey = ''
      this.state = { config: result.config, files: result.files, problems: [], loadedAt: Date.now(), writable }
    } else {
      const key = result.problems.map(formatProblem).join('\n')
      if (key !== this.lastProblemKey) {
        this.log.warn(
          `Config has problems${this.state.config ? '; still using the last working version' : ''}:\n${key}`,
        )
        this.lastProblemKey = key
      }
      this.state = { ...this.state, problems: result.problems, writable, files: this.state.files ?? result.files }
    }
    for (const l of this.listeners) l(this.state)
    return this.state
  }

  onChange(listener: (s: ConfigState) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Watches the directory and reloads 300 ms after the last change. */
  watch(): void {
    if (this.watcher) return
    this.watcher = watch(this.dir, { ignoreInitial: true, depth: 1, awaitWriteFinish: false })
    this.watcher.on('all', (_event, path) => {
      if (/\.(ya?ml|json)$/.test(path) || path.includes('/themes/')) this.schedule()
    })
  }

  private schedule() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.reload(), 300)
  }

  async close(): Promise<void> {
    if (this.timer) clearTimeout(this.timer)
    await this.watcher?.close()
    this.watcher = null
  }
}
