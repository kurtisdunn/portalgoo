'use client'

import { useActionState, useState } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { importTheme, type ImportState } from './actions'
import { PaletteBadge } from './palette-badge'
import { UseThemeButton } from './theme-buttons'

export function ImportThemeForm({ disabled }: { disabled: boolean }) {
  const [mode, setMode] = useState<'css' | 'link'>('css')
  const [state, action, pending] = useActionState<ImportState, FormData>(importTheme, { status: 'idle' })
  return (
    <form action={action}>
      <input type="hidden" name="mode" value={mode} />
      <FieldGroup>
        <Tabs value={mode} onValueChange={(v) => setMode(v as 'css' | 'link')}>
          <TabsList>
            <TabsTrigger value="css">Paste CSS</TabsTrigger>
            <TabsTrigger value="link">Link</TabsTrigger>
          </TabsList>
          <TabsContent value="css" className="mt-3">
            <Field>
              <FieldLabel htmlFor="css">Theme CSS</FieldLabel>
              <Textarea
                id="css"
                name="css"
                rows={8}
                spellCheck={false}
                className="font-mono text-xs"
                placeholder={':root {\n  --background: oklch(1 0 0);\n  ...\n}\n.dark {\n  ...\n}'}
                required
              />
              <FieldDescription>From tweakcn&apos;s Code panel. Only the CSS variables are kept.</FieldDescription>
            </Field>
          </TabsContent>
          <TabsContent value="link" className="mt-3">
            <Field>
              <FieldLabel htmlFor="url">Theme link</FieldLabel>
              <Input
                id="url"
                name="url"
                type="url"
                inputMode="url"
                placeholder="https://tweakcn.com/themes/…"
                required
              />
              <FieldDescription>
                A tweakcn theme page or registry link. It&apos;s fetched once and saved here.
              </FieldDescription>
            </Field>
          </TabsContent>
        </Tabs>
        <Field>
          <FieldLabel htmlFor="theme-name">Name (optional)</FieldLabel>
          <Input id="theme-name" name="name" maxLength={60} placeholder="Taken from the theme if left empty" />
        </Field>
        <div>
          <Button type="submit" disabled={disabled || pending}>
            {pending ? 'Adding…' : 'Add theme'}
          </Button>
        </div>
        {state.status === 'error' && (
          <Alert variant="destructive">
            <AlertDescription>{state.error}</AlertDescription>
          </Alert>
        )}
        {state.status === 'saved' && (
          <Alert>
            <AlertTitle>Added {state.name}</AlertTitle>
            <AlertDescription className="space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {state.report.map((r) => (
                  <PaletteBadge key={r.mode} report={r} />
                ))}
              </div>
              {state.dropped.length > 0 && <p>Left out: {state.dropped.join('; ')}.</p>}
              <UseThemeButton id={state.id} />
            </AlertDescription>
          </Alert>
        )}
      </FieldGroup>
    </form>
  )
}
