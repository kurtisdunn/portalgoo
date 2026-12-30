'use client'

import { useTransition } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { applyTheme, removeTheme } from './actions'

export function UseThemeButton({ id, disabled }: { id: string; disabled?: boolean }) {
  const [pending, start] = useTransition()
  return (
    <Button
      size="sm"
      disabled={disabled || pending}
      onClick={() =>
        start(async () => {
          const r = await applyTheme(id)
          if (r.ok) toast.success(r.message)
          else toast.error(r.error)
        })
      }
    >
      {pending ? 'Switching…' : 'Use this theme'}
    </Button>
  )
}

export function RemoveThemeButton({ id, name }: { id: string; name: string }) {
  const [pending, start] = useTransition()
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={pending}
      aria-label={`Remove ${name}`}
      onClick={() =>
        start(async () => {
          const r = await removeTheme(id)
          if (r.ok) toast.success(r.message)
          else toast.error(r.error)
        })
      }
    >
      Remove
    </Button>
  )
}
