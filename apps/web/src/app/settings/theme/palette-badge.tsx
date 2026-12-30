import { CircleAlert, CircleCheck, CircleX } from 'lucide-react'
import type { PaletteReport } from '@portalgoo/core/theme'
import { Badge } from '@/components/ui/badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

const WORDS = { pass: 'Charts read well', warn: 'Charts need labels', fail: 'Chart colours clash' } as const

/** The chart-palette check for one mode, with the details on hover or focus. Icon and words, never colour alone. */
export function PaletteBadge({ report }: { report: PaletteReport }) {
  const Icon = report.state === 'pass' ? CircleCheck : report.state === 'warn' ? CircleAlert : CircleX
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant="outline" className="cursor-help gap-1" tabIndex={0}>
          <Icon
            className={
              report.state === 'pass'
                ? 'text-status-up'
                : report.state === 'warn'
                  ? 'text-status-warn'
                  : 'text-status-down'
            }
            aria-hidden
          />
          {report.mode === 'light' ? 'Light' : 'Dark'}: {WORDS[report.state]}
        </Badge>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">
        <ul className="space-y-0.5">
          {report.checks.map((c) => (
            <li key={c.name}>
              {c.state === 'pass' ? '✓' : c.state === 'warn' ? '!' : '✗'} {c.name}: {c.detail}
            </li>
          ))}
        </ul>
      </TooltipContent>
    </Tooltip>
  )
}
