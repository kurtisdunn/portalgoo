'use client'

/**
 * The groups grid, live tiles, and edit mode (SPEC.md, "Dashboard UI" and "Settings UI: Edit mode").
 *
 * Groups flow as columns on a laptop (up to `maxColumns`) and stack on phones, one tile to a row. A group is as wide
 * as its widest tile's span. In edit mode groups and tiles get drag handles (mouse, touch and keyboard) and a width
 * control; anything set in dashboard.yaml shows a lock instead. Changes save to layout_overrides as they happen.
 */
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type KeyboardCoordinateGetter,
} from '@dnd-kit/core'
import { rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ChevronDown, GripVertical, Lock } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useId, useRef, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { adoptDiscovered, saveLayout } from '@/app/(dashboard)/actions'
import { ConfigIcon } from '@/components/icon'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  MAX_SPAN,
  moveItem,
  arrangeOrders,
  type LayoutOverride,
  type ResolvedGroup,
  type ResolvedTile,
} from '@/lib/dashboard-layout'
import { cn } from '@/lib/utils'
import type { TileData } from '@/lib/tiles'
import { createContext, useContext } from 'react'

/** Cached results from the server render, so tiles have numbers on first paint. */
const InitialTiles = createContext<Record<string, TileData>>({})
import { LiveTile } from './tile'

export interface DashboardViewProps {
  layout: ResolvedGroup[]
  maxColumns: number
  pollMs: number
  editing: boolean
  /** Cached tile results from the server, for real numbers on first paint. */
  initialTiles?: Record<string, TileData>
}

function PinnedLock({ what }: { what: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={`${what} set in dashboard.yaml`}
          className="text-muted-foreground relative z-10 flex size-10 shrink-0 items-center justify-center rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:size-8"
        >
          <Lock className="size-3.5" aria-hidden />
        </button>
      </TooltipTrigger>
      <TooltipContent>{what} set in dashboard.yaml</TooltipContent>
    </Tooltip>
  )
}

function Handle({ label, ...props }: { label: string } & React.ComponentProps<'button'>) {
  return (
    <button
      type="button"
      aria-label={label}
      className="text-muted-foreground hover:text-foreground relative z-10 flex size-10 shrink-0 cursor-grab touch-none items-center justify-center rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:cursor-grabbing sm:size-8"
      {...props}
    >
      <GripVertical className="size-4" aria-hidden />
    </button>
  )
}

function SpanControl({
  tile,
  maxColumns,
  onChange,
}: {
  tile: ResolvedTile
  maxColumns: number
  onChange: (span: number) => void
}) {
  if (tile.pinned.span) return <PinnedLock what="Width" />
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="relative z-10 h-10 min-w-10 px-2 text-xs tabular-nums sm:h-8"
          aria-label={`Width: ${tile.span} column${tile.span > 1 ? 's' : ''}. Change width`}
        >
          {tile.span}×
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Width</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={String(tile.span)} onValueChange={(v) => onChange(Number(v))}>
          {Array.from({ length: Math.min(MAX_SPAN, maxColumns) }, (_, i) => i + 1).map((n) => (
            <DropdownMenuRadioItem key={n} value={String(n)}>
              {n} column{n > 1 ? 's' : ''}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Edit mode on a tile from a container's labels: where it came from, and a way to keep it in YAML. */
function DiscoveredControl({ tile }: { tile: ResolvedTile }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  if (!tile.discovered) return null
  const { host, container } = tile.discovered
  const adopt = () =>
    start(async () => {
      const r = await adoptDiscovered(tile.id)
      if (r.ok) {
        toast.success(r.message ?? 'Written to dashboard.yaml.')
        router.refresh()
      } else toast.error(r.error)
    })
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          disabled={pending}
          className="relative z-10 mr-1 h-8 px-2 text-xs font-medium"
          aria-label={`Discovered from container ${container} on ${host}. Options`}
        >
          Discovered
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-w-72">
        <DropdownMenuLabel className="font-normal">
          From the labels on container <span className="font-medium">{container}</span> ({host}). Edit the labels to
          change it, or keep it in YAML.
        </DropdownMenuLabel>
        <DropdownMenuItem onSelect={adopt}>Add to dashboard.yaml</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function SortableTile({
  tile,
  pollMs,
  editing,
  maxColumns,
  onSpan,
}: {
  tile: ResolvedTile
  pollMs: number
  editing: boolean
  maxColumns: number
  onSpan: (span: number) => void
}) {
  const initial = useContext(InitialTiles)[tile.id]
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: tile.target,
    // Pinned items can't be dragged but stay drop targets, so others can be placed next to them.
    disabled: { draggable: !editing || tile.pinned.order, droppable: !editing },
  })
  const style = { transform: CSS.Translate.toString(transform), transition: transition, '--span': tile.span }
  return (
    // While editing, the whole tile is the drag area (easier with a finger than the small handle); the handle stays
    // as the keyboard way in. A click on the width or Discovered control doesn't drag: the pointer sensor waits for
    // 4px of movement, the touch sensor for a 150 ms hold.
    <div
      ref={setNodeRef}
      style={style as React.CSSProperties}
      {...(editing && !tile.pinned.order ? listeners : {})}
      className={cn(
        'min-w-0 sm:[grid-column:span_min(var(--span),var(--gcols))]',
        editing && !tile.pinned.order && 'cursor-grab touch-manipulation active:cursor-grabbing',
        isDragging && 'relative z-20 opacity-80',
      )}
    >
      <LiveTile
        tile={tile}
        intervalMs={pollMs}
        initialData={initial}
        className={cn(editing && 'border-dashed', isDragging && 'shadow-lg')}
        editControls={
          editing ? (
            <span className="-my-1 -mr-1.5 flex items-center">
              <DiscoveredControl tile={tile} />
              <SpanControl tile={tile} maxColumns={maxColumns} onChange={onSpan} />
              {tile.pinned.order ? (
                <PinnedLock what="Position" />
              ) : (
                <Handle label={`Move ${tile.name}`} ref={setActivatorNodeRef} {...attributes} />
              )}
            </span>
          ) : undefined
        }
      />
    </div>
  )
}

function GroupSection({
  group,
  pollMs,
  editing,
  maxColumns,
  onSpan,
  onCollapsed,
}: {
  group: ResolvedGroup
  pollMs: number
  editing: boolean
  maxColumns: number
  onSpan: (tile: ResolvedTile, span: number) => void
  onCollapsed: (collapsed: boolean) => void
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: group.target,
    disabled: { draggable: !editing || group.pinned.order, droppable: !editing },
  })
  const [open, setOpen] = useState(!group.collapsed)
  // Follow the saved state when it changes (collapsed in edit mode, then Done is a client navigation).
  const [seenCollapsed, setSeenCollapsed] = useState(group.collapsed)
  if (seenCollapsed !== group.collapsed) {
    setSeenCollapsed(group.collapsed)
    setOpen(!group.collapsed)
  }
  const expanded = editing ? !group.collapsed : open
  const span = Math.min(group.span, maxColumns)
  const headingId = `group-${group.gi}`
  const style = {
    transform: CSS.Translate.toString(transform),
    transition: transition,
    '--gspan': span,
    '--gcols': span,
  }
  return (
    <section
      ref={setNodeRef}
      style={style as React.CSSProperties}
      aria-labelledby={headingId}
      className={cn(
        'flex min-w-0 flex-col gap-3 lg:[grid-column:span_var(--gspan)/span_var(--gspan)]',
        span > 1 && 'md:col-span-2',
        isDragging && 'relative z-20 opacity-80',
        editing && 'bg-muted/40 rounded-xl border border-dashed p-2',
      )}
    >
      <div className="flex min-h-10 items-center gap-1">
        {editing &&
          (group.pinned.order ? (
            <PinnedLock what="Group position" />
          ) : (
            <Handle label={`Move group ${group.name}`} {...attributes} {...listeners} />
          ))}
        <h2 id={headingId} className="flex min-w-0 flex-1 items-center gap-2">
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => (editing ? !group.pinned.collapsed && onCollapsed(!group.collapsed) : setOpen(!open))}
            disabled={editing && group.pinned.collapsed}
            className="font-heading hover:text-foreground flex min-h-10 min-w-0 items-center gap-2 rounded-md text-base font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-default"
          >
            <ConfigIcon name={group.icon} fallback={group.name} className="text-muted-foreground size-4" />
            <span className="truncate">{group.name}</span>
            <ChevronDown
              aria-hidden
              className={cn('text-muted-foreground size-4 shrink-0 transition-transform', !expanded && '-rotate-90')}
            />
          </button>
        </h2>
        {editing && group.pinned.collapsed && <PinnedLock what="Collapsed" />}
      </div>
      {expanded && (
        <SortableContext items={group.tiles.map((t) => t.target)} strategy={rectSortingStrategy}>
          <div className="grid gap-3 sm:[grid-template-columns:repeat(var(--gcols),minmax(0,1fr))]">
            {group.tiles.map((t) => (
              <SortableTile
                key={t.target}
                tile={t}
                pollMs={pollMs}
                editing={editing}
                maxColumns={maxColumns}
                onSpan={(n) => onSpan(t, n)}
              />
            ))}
          </div>
          {group.tiles.length === 0 && (
            <p className="text-muted-foreground text-sm">No tiles yet. Add them in Settings, Tiles.</p>
          )}
        </SortableContext>
      )}
    </section>
  )
}

/** Groups move among groups; a tile moves among the tiles of its own group (`tile:<group>.<tile>`). */
export function sameFamily(active: string, other: string): boolean {
  if (active.startsWith('group:')) return other.startsWith('group:')
  return other.startsWith('tile:') && other.split('.')[0] === active.split('.')[0]
}

/**
 * The keyboard sensor's moves (arrow keys while dragging), limited to the same family. Without this an arrow key can
 * land on the group around the tile, which isn't a place a tile can go, so the move does nothing.
 */
const familyKeyboardCoordinates: KeyboardCoordinateGetter = (event, args) => {
  const active = String(args.context.active?.id ?? '')
  const all = args.context.droppableContainers
  const enabled = all.getEnabled().filter((c) => sameFamily(active, String(c.id)))
  // sortableKeyboardCoordinates only calls getEnabled() and get() on the map.
  const scoped = {
    getEnabled: () => enabled,
    get: (id: Parameters<typeof all.get>[0]) => all.get(id),
  } as unknown as typeof all
  return sortableKeyboardCoordinates(event, { ...args, context: { ...args.context, droppableContainers: scoped } })
}

function relayout(layout: ResolvedGroup[]): ResolvedGroup[] {
  return layout.map((g) => ({ ...g, span: Math.max(1, ...g.tiles.map((t) => t.span)) }))
}

export function DashboardView({ layout: fromServer, maxColumns, pollMs, editing, initialTiles }: DashboardViewProps) {
  const router = useRouter()
  const dndId = useId() // stable ids for dnd-kit's aria attributes, so server and client HTML match
  const [layout, setLayout] = useState(fromServer)
  const [seen, setSeen] = useState(fromServer)
  const [, startTransition] = useTransition()
  if (seen !== fromServer) {
    setSeen(fromServer)
    setLayout(fromServer)
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: familyKeyboardCoordinates }),
  )

  // Layout saves are batched: changes collect per target and go to the server 600 ms after the last one, so a burst
  // of drags or width changes is one request. Leaving the page sends what's waiting.
  const pending = useRef(new Map<string, LayoutOverride>())
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    if (!pending.current.size) return
    const changes = [...pending.current].map(([target, patch]) => ({ target, patch }))
    pending.current.clear()
    startTransition(async () => {
      const r = await saveLayout(changes)
      if (!r.ok) {
        toast.error(r.error)
        setLayout(fromServer)
      }
      router.refresh()
    })
  }, [fromServer, router])
  useEffect(() => {
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [flush])
  const persist = (changes: Array<{ target: string; patch: LayoutOverride }>) => {
    for (const { target, patch } of changes) pending.current.set(target, { ...pending.current.get(target), ...patch })
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(flush, 600)
  }

  // Groups only collide with groups, tiles only with tiles in the same group.
  const collisions: CollisionDetection = (args) =>
    closestCenter({
      ...args,
      droppableContainers: args.droppableContainers.filter((c) => sameFamily(String(args.active.id), String(c.id))),
    })

  const onDragEnd = (e: DragEndEvent) => {
    const from = String(e.active.id)
    const to = e.over ? String(e.over.id) : undefined
    if (!to || from === to) return
    if (from.startsWith('group:')) {
      const a = layout.findIndex((g) => g.target === from)
      const b = layout.findIndex((g) => g.target === to)
      if (a < 0 || b < 0) return
      // Show exactly what will render: next to something pinned in YAML, that may differ from where it was dropped.
      const { overrides, result } = arrangeOrders(moveItem(layout, a, b), (g) => g.gi)
      setLayout(result)
      persist(overrides.map(({ target, order }) => ({ target, patch: { order } })))
      return
    }
    const group = layout.find((g) => g.tiles.some((t) => t.target === from))
    if (!group) return
    const a = group.tiles.findIndex((t) => t.target === from)
    const b = group.tiles.findIndex((t) => t.target === to)
    if (a < 0 || b < 0) return
    const { overrides, result } = arrangeOrders(moveItem(group.tiles, a, b), (t) => t.ti)
    setLayout(layout.map((g) => (g === group ? { ...g, tiles: result } : g)))
    persist(overrides.map(({ target, order }) => ({ target, patch: { order } })))
  }

  const onSpan = (tile: ResolvedTile, span: number) => {
    setLayout(
      relayout(
        layout.map((g) => ({ ...g, tiles: g.tiles.map((t) => (t.target === tile.target ? { ...t, span } : t)) })),
      ),
    )
    persist([{ target: tile.target, patch: { span } }])
  }

  const onCollapsed = (group: ResolvedGroup, collapsed: boolean) => {
    setLayout(layout.map((g) => (g.target === group.target ? { ...g, collapsed } : g)))
    persist([{ target: group.target, patch: { collapsed } }])
  }

  const cols = Math.max(1, Math.min(8, maxColumns))
  return (
    <InitialTiles.Provider value={initialTiles ?? {}}>
      <DndContext id={dndId} sensors={sensors} collisionDetection={collisions} onDragEnd={onDragEnd}>
        <SortableContext items={layout.map((g) => g.target)} strategy={rectSortingStrategy}>
          <div
            style={{ '--cols': cols } as React.CSSProperties}
            className="grid grid-cols-1 items-start gap-x-6 gap-y-8 md:grid-cols-2 lg:[grid-template-columns:repeat(var(--cols),minmax(0,1fr))]"
          >
            {layout.map((g) => (
              <GroupSection
                key={g.target}
                group={g}
                pollMs={pollMs}
                editing={editing}
                maxColumns={cols}
                onSpan={onSpan}
                onCollapsed={(c) => onCollapsed(g, c)}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>
    </InitialTiles.Provider>
  )
}
