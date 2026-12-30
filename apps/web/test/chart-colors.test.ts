import { describe, expect, it } from 'vitest'
import { chartColorVars } from '@/components/ui/chart'

describe('chart colours', () => {
  const config = {
    cpu: { label: 'CPU', theme: { light: '#2a78d6', dark: '#3987e5' } },
    mem: { label: 'Memory', color: 'var(--chart-2)' },
    none: { label: 'No colour' },
  }

  it('uses light-dark() where the browser has it', () => {
    expect(chartColorVars(config)).toEqual({
      '--color-cpu': 'light-dark(#2a78d6, #3987e5)',
      '--color-mem': 'var(--chart-2)',
    })
  })

  it('falls back to the plain colour for the current scheme (older Safari)', () => {
    expect(chartColorVars(config, 'light')).toEqual({ '--color-cpu': '#2a78d6', '--color-mem': 'var(--chart-2)' })
    expect(chartColorVars(config, 'dark')).toEqual({ '--color-cpu': '#3987e5', '--color-mem': 'var(--chart-2)' })
  })
})
