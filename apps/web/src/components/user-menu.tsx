'use client'

import { Code, LayoutGrid, LogOut, Settings } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { authClient } from '@/lib/auth-client'
import { REPO_URL } from '@/lib/repo'

const initial = (name: string) => (name.trim()[0] ?? '?').toUpperCase()

export function UserMenu({ viewer }: { viewer: { name: string; email: string; role: 'admin' | 'viewer' } | null }) {
  const router = useRouter()
  if (!viewer)
    return (
      <Button asChild variant="outline" className="ml-1 h-11 sm:h-9">
        <Link href="/login">Sign in</Link>
      </Button>
    )
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Account: ${viewer.name}`}
          className="ml-1 size-11 rounded-full sm:size-9"
        >
          <span className="bg-secondary text-secondary-foreground flex size-8 items-center justify-center rounded-full text-sm font-medium">
            {initial(viewer.name)}
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        <DropdownMenuLabel className="font-normal">
          <div className="font-medium">{viewer.name}</div>
          <div className="text-muted-foreground text-xs">{viewer.email}</div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {viewer.role === 'admin' && (
          <>
            <DropdownMenuItem asChild>
              <Link href="/?edit=1">
                <LayoutGrid /> Rearrange dashboard
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/settings/integrations">
                <Settings /> Settings
              </Link>
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuItem asChild>
          <a href={REPO_URL} target="_blank" rel="noreferrer">
            <Code /> Source code
          </a>
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={async () => {
            await authClient.signOut()
            router.replace('/login')
            router.refresh()
          }}
        >
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
