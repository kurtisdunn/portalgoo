'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { dismissWizard } from './actions'

/** On the dashboard, for admins, until the setup wizard is finished or dismissed. */
export function ResumeSetupBanner({ step }: { step: string }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  return (
    <div role="region" aria-label="Finish setting up" className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border p-4">
      <p className="min-w-0 flex-1 text-sm">
        <span className="font-medium">Finish setting up Portalgoo.</span>{' '}
        <span className="text-muted-foreground">Machines, apps, a health row and alerts, a few minutes each.</span>
      </p>
      <Button asChild size="sm">
        <Link href={`/welcome?step=${step}`}>Continue setup</Link>
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={pending}
        onClick={() =>
          start(async () => {
            await dismissWizard()
            router.refresh()
          })
        }
      >
        Not now
      </Button>
    </div>
  )
}
