import { TriangleAlert } from 'lucide-react'
import { formatProblem, type ConfigProblem } from '@portalgoo/core/config'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'

/** Shown to admins when the files on disk don't load: Portalgoo keeps the last working version meanwhile. */
export function ConfigProblems({
  problems,
  hasWorkingConfig,
}: {
  problems: ConfigProblem[]
  hasWorkingConfig: boolean
}) {
  if (!problems.length) return null
  return (
    <Alert variant="destructive" className="mb-6">
      <TriangleAlert />
      <AlertTitle>
        {hasWorkingConfig
          ? 'The config has problems. Showing the last working version.'
          : "The config has problems, so there's nothing to show yet."}
      </AlertTitle>
      <AlertDescription>
        <ul className="mt-1 list-disc space-y-0.5 pl-4">
          {problems.slice(0, 8).map((p, i) => (
            <li key={i}>{formatProblem(p)}</li>
          ))}
          {problems.length > 8 && <li>and {problems.length - 8} more</li>}
        </ul>
      </AlertDescription>
    </Alert>
  )
}
