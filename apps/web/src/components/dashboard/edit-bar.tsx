'use client'

import { FileDown, RotateCcw } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { resetLayout, writeLayoutToYaml } from '@/app/(dashboard)/actions'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'

/** The bar at the top in edit mode: Write to YAML, Reset, Done (SPEC.md, Settings UI). */
export function EditBar({ hasChanges, writable }: { hasChanges: boolean; writable: boolean }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const run = (fn: () => Promise<{ ok: true; message?: string } | { ok: false; error: string }>) =>
    start(async () => {
      const r = await fn()
      if (r.ok) toast.success(r.message ?? 'Done.')
      else toast.error(r.error)
      setConfirmOpen(false)
      router.refresh()
    })
  return (
    <div
      role="region"
      aria-label="Layout editor"
      className="bg-card sticky top-16 z-20 mb-8 flex flex-col gap-3 rounded-xl border p-4 shadow-sm sm:flex-row sm:items-center"
    >
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium">Rearranging the dashboard</p>
        <p className="text-muted-foreground">
          Drag the handles to move things, and pick a width for each tile. Changes save as you go.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {writable && (
          <Button variant="outline" disabled={!hasChanges || pending} onClick={() => run(writeLayoutToYaml)}>
            <FileDown aria-hidden /> Save to config file
          </Button>
        )}
        <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
          <DialogTrigger asChild>
            <Button variant="outline" disabled={!hasChanges || pending}>
              <RotateCcw aria-hidden /> Reset
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Reset the layout?</DialogTitle>
              <DialogDescription>
                Order, widths and collapsed groups go back to what the config file says. Changes you haven&apos;t saved
                to it are lost.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose asChild>
                <Button variant="outline">Keep my changes</Button>
              </DialogClose>
              <Button variant="destructive" disabled={pending} onClick={() => run(resetLayout)}>
                Reset layout
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <Button asChild>
          <Link href="/">Done</Link>
        </Button>
      </div>
    </div>
  )
}
