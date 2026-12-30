import { statusLabel, toneOf, type HostState, type ServiceStatus } from '@portalgoo/core/status'
import { cn } from '@/lib/utils'

const TONE_BG = {
  up: 'bg-status-up',
  warn: 'bg-status-warn',
  down: 'bg-status-down',
  asleep: 'bg-status-asleep',
} as const

/**
 * The status dot. Colour is never the only signal: the word is always there for screen readers, and shown next to
 * the dot for anything other than Up (`showWord`).
 */
export function StatusDot({
  status,
  showWord = status !== 'up',
  word: wordOverride,
  className,
}: {
  status: ServiceStatus | HostState
  showWord?: boolean
  /** Words instead of the status label: a host's pill ("Up 3 days"). */
  word?: string
  className?: string
}) {
  const tone = toneOf(status)
  const word = wordOverride ?? statusLabel(status)
  return (
    <span className={cn('inline-flex items-center gap-1.5', className)}>
      <span
        aria-hidden
        className={cn(
          'relative inline-block size-2.5 shrink-0 rounded-full',
          TONE_BG[tone],
          status === 'unknown' && 'bg-transparent ring-2 ring-status-asleep ring-inset',
        )}
      />
      <span className={cn('text-xs font-medium', showWord ? 'text-muted-foreground' : 'sr-only')}>{word}</span>
    </span>
  )
}
