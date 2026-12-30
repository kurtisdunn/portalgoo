import { notFound } from 'next/navigation'
import { runtime } from '@/lib/server/runtime'
import { integrationFormProps } from '../form-props'
import { IntegrationForm } from '../integration-form'
import { requirePage } from '@/lib/server/session'

export const metadata = { title: 'Edit app' }

export default async function EditIntegrationPage({ params }: PageProps<'/settings/integrations/[id]'>) {
  await requirePage('admin', '/settings/integrations')
  const { id } = await params
  const instance = (await runtime()).config.current.config?.integrations.find((i) => i.id === id)
  const props = instance ? await integrationFormProps(instance.type, instance) : null
  if (!props) notFound()
  return <IntegrationForm {...props} />
}
