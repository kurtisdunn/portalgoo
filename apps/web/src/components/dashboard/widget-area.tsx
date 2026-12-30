import type { Widget } from '@portalgoo/core/config'
import type { WidgetProps as WidgetPropsOf } from '@portalgoo/core/plugin'
import { FleetRow } from '@/components/hosts/fleet-row'
import { HealthRow } from './health-row'
import { hostViews } from '@/lib/server/hosts'
import { loadedPlugins } from '@/lib/server/integrations'
import { runtime } from '@/lib/server/runtime'
import { healthWidgetData } from '@/lib/server/status'

/** First health data for the server render, if it comes quickly; otherwise the row loads it after the page. */
async function firstHealth(widget: Widget) {
  const rt = await runtime()
  const timeout = new Promise<undefined>((r) => setTimeout(() => r(undefined), 1500))
  return Promise.race([healthWidgetData(rt, widget).catch(() => undefined), timeout])
}

/**
 * Widgets above the groups, in YAML order (SPEC.md, "Page structure"). Built-in widgets register here; plugin widgets
 * arrive through the plugin loader (M5). Widgets are server components that load their first data, then hand over to
 * client components that poll. An admin sees which configured widgets this version can't draw yet.
 */
type WidgetProps = { widget: Widget; index: number; isAdmin: boolean }
const WIDGETS: Record<string, (props: WidgetProps) => Promise<React.ReactNode> | React.ReactNode> = {
  health: async ({ widget, index, isAdmin }) => (
    <HealthRow index={index} isAdmin={isAdmin} initial={await firstHealth(widget)} />
  ),
  fleet: async ({ widget }) => {
    const initial = await hostViews(await runtime())
    const title = typeof widget.title === 'string' ? widget.title : undefined
    return <FleetRow initial={initial} title={title} />
  },
}

/**
 * A plugin's widget ("example-pack/banner"): its component with the entry's options, checked against its schema, and the
 * first server data it asked for. The component is a client component; it reaches /api through `widgetApi`.
 */
async function PluginWidget({ widget, index, isAdmin }: WidgetProps) {
  const def = loadedPlugins().widgets.get(widget.type)!
  const { type, ...rest } = widget
  const parsed = def.options ? def.options.safeParse(rest) : { success: true as const, data: rest }
  if (!parsed.success)
    return isAdmin ? (
      <p className="text-destructive text-sm">
        dashboard.yaml, {type} widget:{' '}
        {parsed.error.issues
          .map((i: { path: PropertyKey[]; message: string }) => `${i.path.join('.') || 'options'}: ${i.message}`)
          .join('; ')}
      </p>
    ) : null
  const data = def.data === 'health' ? await firstHealth(widget) : undefined
  const C = def.component as unknown as React.ComponentType<WidgetPropsOf>
  return <C type={type} widgetKey={`${type}-${index}`} index={index} options={parsed.data} data={data} />
}

const drawable = (type: string) => !!WIDGETS[type] || loadedPlugins().widgets.has(type)

export function WidgetArea({ widgets, isAdmin }: { widgets: Widget[]; isAdmin: boolean }) {
  const drawn = widgets.map((w, index) => ({ w, index })).filter(({ w }) => drawable(w.type))
  const missing = widgets.filter((w) => !drawable(w.type)).map((w) => w.type)
  if (!drawn.length && !(isAdmin && missing.length)) return null
  return (
    <div className="mb-10 flex flex-col gap-8">
      {drawn.map(({ w, index }) => {
        const W = WIDGETS[w.type] ?? PluginWidget
        return <W key={`${w.type}-${index}`} widget={w} index={index} isAdmin={isAdmin} />
      })}
      {isAdmin && missing.length > 0 && (
        <p className="text-muted-foreground text-sm">
          Not shown yet: {missing.join(', ')}. This version of Portalgoo doesn&apos;t draw{' '}
          {missing.length > 1 ? 'these widgets' : 'this widget'} yet.
        </p>
      )}
    </div>
  )
}
