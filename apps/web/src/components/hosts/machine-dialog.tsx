'use client'

/**
 * The machine view over the dashboard: a large Dialog on desktop, a Drawer on phones (SPEC.md "The machine view").
 * Closing goes back, so the dashboard keeps its scroll position.
 */
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from '@/components/ui/drawer'
import { useIsMobile } from '@/hooks/use-mobile'
import { MachineView, type MachineViewProps } from './machine-view'

export function MachineDialog(props: MachineViewProps & { hostName: string }) {
  const router = useRouter()
  const mobile = useIsMobile()
  const [open, setOpen] = useState(true)
  const close = (o: boolean) => {
    if (o) return
    setOpen(false)
    router.back()
  }
  const body = <MachineView {...props} framed />
  if (mobile)
    return (
      <Drawer open={open} onOpenChange={close}>
        <DrawerContent className="bg-background max-h-[94dvh]">
          <DrawerTitle className="sr-only">{props.hostName}</DrawerTitle>
          <DrawerDescription className="sr-only">Charts and details for {props.hostName}</DrawerDescription>
          <div className="overflow-y-auto">{body}</div>
        </DrawerContent>
      </Drawer>
    )
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        overlayClassName="bg-black/60"
        className="bg-background block max-h-[94dvh] w-[min(1400px,calc(100vw-3rem))] max-w-none gap-0 overflow-y-auto p-0 sm:max-w-none"
      >
        <DialogTitle className="sr-only">{props.hostName}</DialogTitle>
        <DialogDescription className="sr-only">Charts and details for {props.hostName}</DialogDescription>
        {body}
      </DialogContent>
    </Dialog>
  )
}
