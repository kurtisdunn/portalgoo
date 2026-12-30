'use client'

import { Power, RotateCw } from 'lucide-react'
import { useTransition } from 'react'
import { toast } from 'sonner'
import { restartContainer, wakeHost } from '@/app/hosts/actions'
import { Button } from '@/components/ui/button'

/** Admins: send a Wake-on-LAN packet to a host with wol: in hosts.yaml. */
export function WakeButton({ hostId, name }: { hostId: string; name: string }) {
  const [pending, start] = useTransition()
  return (
    <Button
      variant="outline"
      size="sm"
      className="min-h-10 sm:min-h-8"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await wakeHost(hostId)
          if (r.ok) toast.success(r.message)
          else toast.error(r.error)
        })
      }
      aria-label={`Wake ${name}`}
    >
      <Power aria-hidden /> {pending ? 'Waking…' : 'Wake'}
    </Button>
  )
}

/** Admins: ask the host's agent to restart a container. */
export function RestartButton({ hostId, container }: { hostId: string; container: string }) {
  const [pending, start] = useTransition()
  return (
    <Button
      variant="ghost"
      size="sm"
      className="h-8 px-2"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await restartContainer(hostId, container)
          if (r.ok) toast.success(r.message)
          else toast.error(r.error)
        })
      }
      aria-label={`Restart ${container}`}
      title={`Restart ${container}`}
    >
      <RotateCw className={pending ? 'animate-spin' : undefined} aria-hidden />
    </Button>
  )
}
