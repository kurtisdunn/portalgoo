import { notFound } from 'next/navigation'
import { MachineDialog } from '@/components/hosts/machine-dialog'
import { machineProps } from '@/lib/server/machine'
import { requirePage } from '@/lib/server/session'

/** The machine view opened from a fleet card: the dashboard stays underneath. */
export default async function MachineModal({ params, searchParams }: PageProps<'/hosts/[id]'>) {
  const { id } = await params
  await requirePage('view', `/hosts/${id}`)
  // Machine views follow roles even when the dashboard is public (SPEC.md, Authentication).
  const props = await machineProps(id, (await searchParams).range)
  if (!props) notFound()
  return <MachineDialog {...props} />
}
