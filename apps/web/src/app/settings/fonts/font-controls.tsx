'use client'

import { Upload } from 'lucide-react'
import { useRef, useTransition } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { removeFont, uploadFont } from './actions'

export function UploadFontForm({ disabled }: { disabled?: boolean }) {
  const [pending, start] = useTransition()
  const input = useRef<HTMLInputElement>(null)
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        const files = Array.from(input.current?.files ?? [])
        if (!files.length) return toast.error('Choose a .woff2 file.')
        start(async () => {
          for (const file of files) {
            const form = new FormData()
            form.set('file', file)
            const r = await uploadFont(form)
            if (r.ok) toast.success(r.message)
            else toast.error(r.error)
          }
          if (input.current) input.current.value = ''
        })
      }}
      className="flex flex-col gap-3 sm:flex-row sm:items-end"
    >
      <Field className="flex-1">
        <FieldLabel htmlFor="font-file">WOFF2 files</FieldLabel>
        <Input
          id="font-file"
          ref={input}
          type="file"
          accept=".woff2,font/woff2"
          multiple
          disabled={disabled || pending}
        />
        <FieldDescription>Up to 2 MB each. Subsets (Latin only) keep pages fast.</FieldDescription>
      </Field>
      <Button type="submit" disabled={disabled || pending}>
        <Upload aria-hidden /> {pending ? 'Uploading…' : 'Upload'}
      </Button>
    </form>
  )
}

export function RemoveFontButton({ file, family }: { file: string; family: string }) {
  const [pending, start] = useTransition()
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={pending}
      aria-label={`Remove ${family} (${file})`}
      onClick={() =>
        start(async () => {
          const r = await removeFont(file)
          if (r.ok) toast.success(r.message)
          else toast.error(r.error)
        })
      }
    >
      Remove
    </Button>
  )
}
