import { FileText } from 'lucide-react'

/** The top of a settings page: its name, one plain sentence on what it's for, and at most one main action. */
export function PageHeader({
  title,
  children,
  action,
}: {
  title: string
  children?: React.ReactNode
  action?: React.ReactNode
}) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start">
      <div className="min-w-0 flex-1">
        <h1 className="font-heading text-2xl font-medium">{title}</h1>
        {children && <p className="text-muted-foreground mt-1 max-w-prose text-sm leading-relaxed">{children}</p>}
      </div>
      {action && <div className="shrink-0 max-sm:[&>*]:w-full">{action}</div>}
    </div>
  )
}

/**
 * Where a page's changes end up, for whoever edits the config by hand. Kept quiet at the bottom of the page so the
 * page itself talks about the home, not the files.
 */
export function SavedIn({ file, children }: { file: string; children?: React.ReactNode }) {
  return (
    <p className="text-muted-foreground mt-10 flex items-start gap-2 border-t pt-4 text-xs leading-relaxed">
      <FileText className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>
        Saved to <code className="font-mono">{file}</code> in the config folder.{children ? <> {children}</> : null}
      </span>
    </p>
  )
}
