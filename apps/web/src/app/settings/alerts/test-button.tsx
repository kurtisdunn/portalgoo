'use client'

import { useTransition } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { sendTest } from './actions'

export function TestButton({ channel, label }: { channel: string; label: string }) {
  const [pending, start] = useTransition()
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={pending}
      aria-label={`Send a test to ${label}`}
      onClick={() =>
        start(async () => {
          const r = await sendTest(channel)
          if (r.ok) toast.success(r.message)
          else toast.error(r.error)
        })
      }
    >
      {pending ? 'Sending…' : 'Send test'}
    </Button>
  )
}
