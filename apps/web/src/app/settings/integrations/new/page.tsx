import { notFound } from 'next/navigation'
import { integrationFormProps } from '../form-props'
import { IntegrationForm } from '../integration-form'
import { requirePage } from '@/lib/server/session'

export const metadata = { title: 'Add an app' }

export default async function NewIntegrationPage({ searchParams }: PageProps<'/settings/integrations/new'>) {
  await requirePage('admin', '/settings/integrations/new')
  const type = (await searchParams).type
  const props = typeof type === 'string' ? await integrationFormProps(type) : null
  if (!props) notFound()
  return <IntegrationForm {...props} />
}
