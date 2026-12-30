import 'server-only'
import { formatDate } from '@portalgoo/core/format'
import type { IntegrationInstance } from '@portalgoo/core/config'
import { describeForm, secretNameFor, toFormValues } from '@/lib/schema-form'
import { integrationRegistry } from '@/lib/server/integrations'
import { runtime } from '@/lib/server/runtime'
import type { IntegrationFormProps } from './integration-form'

/** Everything the generated form needs, built on the server from the registry's JSON Schema. */
export async function integrationFormProps(
  type: string,
  instance?: IntegrationInstance,
): Promise<IntegrationFormProps | null> {
  const rt = await runtime()
  const def = integrationRegistry().get(type)
  if (!def) return null
  const fields = describeForm(integrationRegistry().optionsJsonSchema(type), def.secrets as string[])
  const stored = new Map((await rt.secrets.list()).map((s) => [s.name, s]))
  const secretState: IntegrationFormProps['secretState'] = {}
  for (const opt of def.secrets as string[]) {
    const ref = (instance as Record<string, unknown> | undefined)?.[opt] as { secret?: string } | undefined
    const name = ref?.secret ?? (instance ? secretNameFor(instance.id, opt) : undefined)
    const info = name ? stored.get(name) : undefined
    secretState[opt] = {
      name,
      status: !info ? 'missing' : info.source === 'environment' ? 'environment' : 'database',
      changed: info?.updatedAt ? formatDate(info.updatedAt) : undefined,
    }
  }
  const { config, files, writable } = rt.config.current
  return {
    type: def.type,
    typeName: def.name,
    icon: def.icon,
    docsUrl: def.docsUrl,
    fields,
    values: toFormValues(fields, instance as Record<string, unknown> | undefined),
    secretState,
    instance: instance ? { id: instance.id, name: instance.name ?? '', host: instance.host ?? '' } : undefined,
    hosts: (config?.hosts ?? []).map((h) => ({ id: h.id, name: h.name })),
    takenIds: (config?.integrations ?? []).map((i) => i.id),
    expectedHash: files?.integrations.hash ?? null,
    writable,
    configDir: rt.env.configDir,
  }
}
