'use client'

import { Plus } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { ConfigIcon } from '@/components/icon'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'

const CATEGORY_NAMES: Record<string, string> = {
  media: 'Media',
  downloads: 'Downloads',
  network: 'Network',
  home: 'Home',
  dev: 'Development',
  data: 'Databases',
  system: 'System',
  other: 'Other',
}

/** Add integration: a searchable list of every type this build knows, grouped by category. */
export function AddIntegrationPicker({
  types,
}: {
  types: Array<{ type: string; name: string; icon: string; category: string }>
}) {
  const [open, setOpen] = useState(false)
  const router = useRouter()
  const byCategory = Object.entries(CATEGORY_NAMES)
    .map(([key, label]) => ({ label, items: types.filter((t) => t.category === key) }))
    .filter((c) => c.items.length)
  return (
    <>
      <Button onClick={() => setOpen(true)} className="h-11 sm:h-9">
        <Plus aria-hidden /> Add an app
      </Button>
      <CommandDialog open={open} onOpenChange={setOpen} title="Add an app" description="Pick the app to connect">
        <Command>
          <CommandInput placeholder="Search apps" />
          <CommandList>
            <CommandEmpty>Portalgoo doesn&apos;t know an app by that name yet. The JSON endpoint option works with most apps that have an API.</CommandEmpty>
            {byCategory.map((c) => (
              <CommandGroup key={c.label} heading={c.label}>
                {c.items.map((t) => (
                  <CommandItem
                    key={t.type}
                    value={`${t.name} ${t.type}`}
                    onSelect={() => {
                      setOpen(false)
                      router.push(`/settings/integrations/new?type=${encodeURIComponent(t.type)}`)
                    }}
                    className="min-h-10"
                  >
                    <ConfigIcon name={t.icon} fallback={t.name} className="size-4" />
                    {t.name}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </CommandDialog>
    </>
  )
}
