'use client'

import type { WidgetProps } from '@portalgoo/core/plugin'

/** `example-pack/banner`: one line of text, with an optional link. */
export function Banner({ options }: WidgetProps<{ text: string; link?: string }>) {
  return (
    <section aria-label="Notice" className="bg-card text-card-foreground flex items-center gap-3 rounded-xl border p-4">
      {/* A plain img: the picture comes from the plugin's own assets folder. */}
      <img src="/plugins/example-pack/buoy.svg" alt="" width={24} height={24} />
      <p className="min-w-0 text-sm">
        {options.link ? (
          <a href={options.link} className="underline underline-offset-4">
            {options.text}
          </a>
        ) : (
          options.text
        )}
      </p>
    </section>
  )
}
