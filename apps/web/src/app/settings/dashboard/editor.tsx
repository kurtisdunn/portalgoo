'use client'

/**
 * Settings > Dashboard: groups and tiles as a list (SPEC.md, Settings UI). Adding, removing, renaming and picking
 * fields write dashboard.yaml directly; order and widths are the layout editor's job, on the dashboard itself.
 */
import { LayoutGrid, Pencil, Plus, Trash2 } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { ConfigIcon } from '@/components/icon'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { MAX_FIELDS } from '@/lib/dashboard-layout'
import { PageHeader } from '../page-header'
import { cn } from '@/lib/utils'
import type { GroupInput, TileInput } from '@/lib/dashboard-yaml'
import {
  addGroupAction,
  addTileAction,
  removeGroupAction,
  removeTileAction,
  updateGroupAction,
  updateTileAction,
  type DashboardResult,
} from './actions'

export interface EditorIntegration {
  id: string
  name: string
  typeName: string
  icon?: string
  /** False when this build doesn't include the integration's type: fields are typed by hand. */
  known: boolean
  fields: Array<{ key: string; label: string; description?: string }>
  defaultFields: string[]
}

type EditorGroup = GroupInput & { tiles: TileInput[] }

type Dialogs =
  | { kind: 'group'; gi?: number }
  | { kind: 'tile'; gi: number; ti?: number }
  | { kind: 'remove-group'; gi: number }
  | { kind: 'remove-tile'; gi: number; ti: number }
  | null

export function DashboardEditor({
  groups,
  integrations,
  hash: initialHash,
  writable,
}: {
  groups: EditorGroup[]
  integrations: EditorIntegration[]
  hash: string | null
  writable: boolean
}) {
  const router = useRouter()
  const [dialog, setDialog] = useState<Dialogs>(null)
  const [hash, setHash] = useState(initialHash)
  const [seenHash, setSeenHash] = useState(initialHash)
  const [pending, start] = useTransition()
  if (seenHash !== initialHash) {
    setSeenHash(initialHash)
    setHash(initialHash)
  }

  const run = (fn: (hash: string | null) => Promise<DashboardResult>) =>
    new Promise<boolean>((resolve) =>
      start(async () => {
        const r = await fn(hash)
        if (r.ok) {
          setHash(r.hash)
          toast.success(r.message)
          setDialog(null)
          router.refresh()
        } else toast.error(r.error)
        resolve(r.ok)
      }),
    )

  const byId = new Map(integrations.map((i) => [i.id, i]))
  const tileLabel = (t: TileInput) =>
    t.name ?? (t.integration ? (byId.get(t.integration)?.name ?? t.integration) : 'Tile')

  return (
    <>
      <PageHeader
        title="Tiles"
        action={
          <div className="flex flex-wrap gap-2 max-sm:[&>*]:flex-1">
            <Button asChild variant="outline" className="h-11 sm:h-9">
              <Link href="/?edit=1">
                <LayoutGrid aria-hidden /> Rearrange
              </Link>
            </Button>
            {writable && (
              <Button onClick={() => setDialog({ kind: 'group' })} className="h-11 sm:h-9">
                <Plus aria-hidden /> Add a group
              </Button>
            )}
          </div>
        }
      >
        What&apos;s on the dashboard, in groups like Media or Network. To move things around or make a tile wider, use
        Rearrange.
      </PageHeader>

      {groups.length === 0 && (
        <div className="rounded-xl border border-dashed p-8 text-center">
          <p className="font-medium">No groups yet</p>
          <p className="text-muted-foreground mt-1 text-sm">A group is a column of tiles, like Media or Network.</p>
        </div>
      )}

      <div className="space-y-4 pb-2">
        {groups.map((g, gi) => (
          <section key={gi} aria-labelledby={`sg-${gi}`} className="overflow-hidden rounded-xl border">
            <div className="bg-muted/30 flex min-h-14 flex-wrap items-center gap-2 border-b py-2 pr-2 pl-4">
              <ConfigIcon name={g.icon} fallback={g.name} className="text-muted-foreground size-4" />
              <h2 id={`sg-${gi}`} className="font-heading min-w-0 flex-1 truncate font-medium">
                {g.name}
                <span className="text-muted-foreground ml-2 text-sm font-normal">
                  {g.tiles.length} tile{g.tiles.length === 1 ? '' : 's'}
                </span>
              </h2>
              {writable && (
                <div className="flex gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-11 sm:h-8"
                    onClick={() => setDialog({ kind: 'tile', gi })}
                  >
                    <Plus aria-hidden /> Add tile
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground hover:text-foreground size-11 sm:size-8"
                    aria-label={`Rename ${g.name}`}
                    onClick={() => setDialog({ kind: 'group', gi })}
                  >
                    <Pencil aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground hover:text-destructive size-11 sm:size-8"
                    aria-label={`Remove ${g.name}`}
                    onClick={() => setDialog({ kind: 'remove-group', gi })}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
              )}
            </div>
            {g.tiles.length > 0 ? (
              <ul className="divide-y">
                {g.tiles.map((t, ti) => {
                  const inst = t.integration ? byId.get(t.integration) : undefined
                  const shown = t.fields?.length ? t.fields : (inst?.defaultFields ?? [])
                  const label = (k: string) => inst?.fields.find((f) => f.key === k)?.label ?? k
                  return (
                    <li
                      key={ti}
                      className={cn(
                        'relative flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 py-2 pr-2 pl-4 sm:flex-nowrap',
                        writable && 'hover:bg-accent/50 transition-colors',
                      )}
                    >
                      <span className="bg-muted flex size-8 shrink-0 items-center justify-center rounded-lg">
                        <ConfigIcon name={t.icon ?? inst?.icon} fallback={tileLabel(t)} className="size-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">
                          {writable ? (
                            <button
                              type="button"
                              onClick={() => setDialog({ kind: 'tile', gi, ti })}
                              className="cursor-pointer text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
                            >
                              {tileLabel(t)}
                            </button>
                          ) : (
                            tileLabel(t)
                          )}
                        </p>
                        <p className="text-muted-foreground truncate text-xs">
                          {t.integration
                            ? inst
                              ? inst.typeName === tileLabel(t)
                                ? 'Live numbers'
                                : inst.typeName
                              : `App "${t.integration}" isn't set up`
                            : t.href
                              ? t.href
                              : 'Text only'}
                          {t.check
                            ? ` · checked by ${Object.keys(t.check).find((k) => t.check?.[k as keyof typeof t.check])}`
                            : ''}
                          {shown.length > 0 && <span className="sm:hidden"> · {shown.map(label).join(', ')}</span>}
                        </p>
                      </div>
                      {shown.length > 0 && (
                        <p className="text-muted-foreground hidden shrink-0 text-xs max-sm:hidden sm:block">
                          {shown.map(label).join(' · ')}
                        </p>
                      )}
                      {writable && (
                        <div className="relative z-10 flex gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="text-muted-foreground hover:text-foreground size-11 sm:size-8"
                            aria-label={`Edit ${tileLabel(t)}`}
                            onClick={() => setDialog({ kind: 'tile', gi, ti })}
                          >
                            <Pencil aria-hidden />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="text-muted-foreground hover:text-destructive size-11 sm:size-8"
                            aria-label={`Remove ${tileLabel(t)}`}
                            onClick={() => setDialog({ kind: 'remove-tile', gi, ti })}
                          >
                            <Trash2 aria-hidden />
                          </Button>
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p className="text-muted-foreground p-3 text-sm">No tiles in this group yet.</p>
            )}
          </section>
        ))}
      </div>

      <GroupDialog
        open={dialog?.kind === 'group'}
        group={dialog?.kind === 'group' && dialog.gi !== undefined ? groups[dialog.gi] : undefined}
        pending={pending}
        onClose={() => setDialog(null)}
        onSave={(input) =>
          dialog?.kind === 'group' && dialog.gi !== undefined
            ? run((h) => updateGroupAction(dialog.gi!, input, h))
            : run((h) => addGroupAction(input, h))
        }
      />
      {dialog?.kind === 'tile' && (
        <TileDialog
          key={`${dialog.gi}.${dialog.ti ?? 'new'}`}
          tile={dialog.ti !== undefined ? groups[dialog.gi]?.tiles[dialog.ti] : undefined}
          groupName={groups[dialog.gi]?.name ?? ''}
          integrations={integrations}
          pending={pending}
          onClose={() => setDialog(null)}
          onSave={(input) =>
            dialog.ti !== undefined
              ? run((h) => updateTileAction(dialog.gi, dialog.ti!, input, h))
              : run((h) => addTileAction(dialog.gi, input, h))
          }
        />
      )}
      <ConfirmDialog
        open={dialog?.kind === 'remove-group' || dialog?.kind === 'remove-tile'}
        title={
          dialog?.kind === 'remove-group'
            ? `Remove ${groups[dialog.gi]?.name}?`
            : dialog?.kind === 'remove-tile'
              ? `Remove ${tileLabel(groups[dialog.gi]?.tiles[dialog.ti] ?? {})}?`
              : ''
        }
        description={
          dialog?.kind === 'remove-group'
            ? `The group and its ${groups[dialog.gi]?.tiles.length ?? 0} tiles leave the dashboard. The apps stay connected.`
            : 'The tile leaves the dashboard. Its app stays connected.'
        }
        action={dialog?.kind === 'remove-group' ? 'Remove group' : 'Remove tile'}
        pending={pending}
        onClose={() => setDialog(null)}
        onConfirm={() =>
          dialog?.kind === 'remove-group'
            ? run((h) => removeGroupAction(dialog.gi, h))
            : dialog?.kind === 'remove-tile'
              ? run((h) => removeTileAction(dialog.gi, dialog.ti, h))
              : Promise.resolve(false)
        }
      />
    </>
  )
}

function ConfirmDialog(props: {
  open: boolean
  title: string
  description: string
  action: string
  pending: boolean
  onClose: () => void
  onConfirm: () => void
}) {
  return (
    <Dialog open={props.open} onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          <DialogDescription>{props.description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Keep it</Button>
          </DialogClose>
          <Button variant="destructive" disabled={props.pending} onClick={props.onConfirm}>
            {props.action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function GroupDialog(props: {
  open: boolean
  group?: GroupInput
  pending: boolean
  onClose: () => void
  onSave: (g: GroupInput) => void
}) {
  return (
    <Dialog open={props.open} onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent>
        <form
          key={props.group?.name ?? 'new'}
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault()
            const f = new FormData(e.currentTarget)
            props.onSave({ name: String(f.get('name') ?? ''), icon: String(f.get('icon') ?? '') })
          }}
        >
          <DialogHeader>
            <DialogTitle>{props.group ? 'Rename group' : 'Add a group'}</DialogTitle>
            <DialogDescription>A group is a column of tiles on the dashboard.</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="group-name">Name</FieldLabel>
              <Input id="group-name" name="name" required defaultValue={props.group?.name} placeholder="Media" />
            </Field>
            <Field>
              <FieldLabel htmlFor="group-icon">
                Icon <span className="text-muted-foreground font-normal">(optional)</span>
              </FieldLabel>
              <Input id="group-icon" name="icon" defaultValue={props.group?.icon} placeholder="play-circle" />
              <FieldDescription>A Lucide icon name, or an image in the config&apos;s assets folder.</FieldDescription>
            </Field>
          </FieldGroup>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={props.pending}>
              {props.group ? 'Save group' : 'Add group'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

type CheckKind = 'none' | 'http' | 'tcp' | 'ping'

function TileDialog(props: {
  tile?: TileInput
  groupName: string
  integrations: EditorIntegration[]
  pending: boolean
  onClose: () => void
  onSave: (t: TileInput) => void
}) {
  const t = props.tile
  const [source, setSource] = useState<'app' | 'link'>(
    t && !t.integration ? 'link' : props.integrations.length ? 'app' : 'link',
  )
  const [integration, setIntegration] = useState(t?.integration ?? props.integrations[0]?.id ?? '')
  const inst = props.integrations.find((i) => i.id === integration)
  const [fields, setFields] = useState<string[]>(t?.fields ?? [])
  const [typedFields, setTypedFields] = useState((t?.fields ?? []).join(', '))
  const initialCheck = (t?.check && (Object.keys(t.check).find((k) => t.check?.[k as 'http']) as CheckKind)) || 'none'
  const [checkKind, setCheckKind] = useState<CheckKind>(initialCheck)
  const [error, setError] = useState<string | null>(null)

  const toggle = (key: string, on: boolean) => {
    setError(null)
    if (on && fields.length >= MAX_FIELDS) {
      setError('A tile shows up to four numbers. Untick one first.')
      return
    }
    setFields(on ? [...fields, key] : fields.filter((f) => f !== key))
  }

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const str = (k: string) => String(f.get(k) ?? '').trim()
    const chosen =
      source === 'app'
        ? inst?.known
          ? fields
          : typedFields
              .split(/[,\s]+/)
              .map((x) => x.trim())
              .filter(Boolean)
        : []
    if (chosen.length > MAX_FIELDS) return setError('A tile shows up to four numbers.')
    const checkValue = str('check')
    props.onSave({
      integration: source === 'app' ? integration : undefined,
      name: str('name'),
      href: str('href'),
      icon: str('icon'),
      description: str('description'),
      fields: chosen,
      check: source === 'app' ? t?.check : checkKind !== 'none' && checkValue ? { [checkKind]: checkValue } : undefined,
    })
  }

  return (
    <Dialog open onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <form className="space-y-5" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{t ? 'Edit tile' : `Add a tile to ${props.groupName}`}</DialogTitle>
            <DialogDescription>Tiles show an app&apos;s numbers, or a link with a status check.</DialogDescription>
          </DialogHeader>
          {!t && (
            <Tabs value={source} onValueChange={(v) => setSource(v as 'app' | 'link')}>
              <TabsList className="w-full">
                <TabsTrigger value="app" disabled={!props.integrations.length} className="min-h-9">
                  An app
                </TabsTrigger>
                <TabsTrigger value="link" className="min-h-9">
                  A link
                </TabsTrigger>
              </TabsList>
            </Tabs>
          )}
          <FieldGroup>
            {source === 'app' && (
              <Field>
                <FieldLabel htmlFor="tile-integration">App</FieldLabel>
                <Select
                  value={integration}
                  onValueChange={(v) => {
                    setIntegration(v)
                    setFields([])
                    setTypedFields('')
                  }}
                >
                  <SelectTrigger id="tile-integration" className="w-full">
                    <SelectValue placeholder="Choose an integration" />
                  </SelectTrigger>
                  <SelectContent>
                    {props.integrations.map((i) => (
                      <SelectItem key={i.id} value={i.id}>
                        {i.name} ({i.typeName})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription>
                  Not listed?{' '}
                  <Link href="/settings/integrations" className="underline">
                    Add an integration
                  </Link>{' '}
                  first.
                </FieldDescription>
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor="tile-name">
                Name{source === 'app' && <span className="text-muted-foreground font-normal"> (optional)</span>}
              </FieldLabel>
              <Input
                id="tile-name"
                name="name"
                defaultValue={t?.name}
                required={source === 'link'}
                placeholder={source === 'app' ? inst?.name : 'Router'}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="tile-href">
                Opens <span className="text-muted-foreground font-normal">(optional)</span>
              </FieldLabel>
              <Input
                id="tile-href"
                name="href"
                type="url"
                inputMode="url"
                defaultValue={t?.href}
                placeholder="https://192.168.1.10:8989"
              />
              <FieldDescription>Where a click on the tile goes.</FieldDescription>
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="tile-icon">
                  Icon <span className="text-muted-foreground font-normal">(optional)</span>
                </FieldLabel>
                <Input id="tile-icon" name="icon" defaultValue={t?.icon} placeholder={inst?.icon ?? 'router'} />
              </Field>
              <Field>
                <FieldLabel htmlFor="tile-description">
                  Description <span className="text-muted-foreground font-normal">(optional)</span>
                </FieldLabel>
                <Input id="tile-description" name="description" defaultValue={t?.description} />
              </Field>
            </div>
          </FieldGroup>

          {source === 'app' && inst && (
            <FieldSet>
              <FieldLegend variant="label">Numbers on the tile</FieldLegend>
              {inst.known ? (
                <>
                  <FieldDescription>
                    Pick up to four, in the order they should appear. None picked shows{' '}
                    {inst.defaultFields.map((k) => inst.fields.find((f) => f.key === k)?.label ?? k).join(', ') ||
                      'no numbers'}
                    .
                  </FieldDescription>
                  <ul className="grid gap-1 sm:grid-cols-2">
                    {inst.fields.map((f) => {
                      const at = fields.indexOf(f.key)
                      return (
                        <li key={f.key}>
                          <label className="hover:bg-accent flex min-h-10 cursor-pointer items-start gap-2.5 rounded-md p-2 text-sm">
                            <Checkbox
                              checked={at >= 0}
                              onCheckedChange={(c) => toggle(f.key, c === true)}
                              className="mt-0.5"
                              aria-describedby={f.description ? `fd-${f.key}` : undefined}
                            />
                            <span className="min-w-0 flex-1">
                              <span className="font-medium">{f.label}</span>
                              {f.description && (
                                <span id={`fd-${f.key}`} className="text-muted-foreground block text-xs">
                                  {f.description}
                                </span>
                              )}
                            </span>
                            {at >= 0 && (
                              <span
                                className="text-muted-foreground text-xs tabular-nums"
                                aria-label={`Position ${at + 1}`}
                              >
                                {at + 1}
                              </span>
                            )}
                          </label>
                        </li>
                      )
                    })}
                  </ul>
                  <p className="text-muted-foreground text-xs" aria-live="polite">
                    {fields.length} of {MAX_FIELDS} picked
                  </p>
                </>
              ) : (
                <Field>
                  <Input
                    aria-label="Field names"
                    value={typedFields}
                    onChange={(e) => setTypedFields(e.target.value)}
                    placeholder="wanted, queued, series"
                  />
                  <FieldDescription>
                    This build doesn&apos;t include {inst.typeName}, so type its field names, separated by commas.
                  </FieldDescription>
                </Field>
              )}
            </FieldSet>
          )}

          {source === 'link' && (
            <FieldSet>
              <FieldLegend variant="label">Status check</FieldLegend>
              <div className="grid gap-2 sm:grid-cols-[9rem_1fr]">
                <Select value={checkKind} onValueChange={(v) => setCheckKind(v as CheckKind)}>
                  <SelectTrigger aria-label="Kind of check" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No check</SelectItem>
                    <SelectItem value="http">HTTP</SelectItem>
                    <SelectItem value="tcp">TCP port</SelectItem>
                    <SelectItem value="ping">Ping</SelectItem>
                  </SelectContent>
                </Select>
                {checkKind !== 'none' && (
                  <Input
                    key={checkKind}
                    name="check"
                    aria-label="Address to check"
                    required
                    defaultValue={t?.check?.[checkKind]}
                    placeholder={
                      checkKind === 'http'
                        ? 'https://192.168.1.10'
                        : checkKind === 'tcp'
                          ? '192.168.1.10:22'
                          : '192.168.1.1'
                    }
                  />
                )}
              </div>
            </FieldSet>
          )}

          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={props.pending || (source === 'app' && !integration)}>
              {t ? 'Save tile' : 'Add tile'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
