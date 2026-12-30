import type { KeyboardEvent } from 'react'

/**
 * Arrow keys for a `role="radiogroup"` of buttons (WAI-ARIA radio group): Left/Up and Right/Down move to the previous
 * or next option and choose it, Home and End the first and last. Put it on the group; give the checked option
 * tabIndex 0 and the rest -1, so Tab enters the group once.
 */
export function radioKeyDown<T>(
  e: KeyboardEvent<HTMLElement>,
  values: readonly T[],
  current: T,
  choose: (v: T) => void,
) {
  const i = values.indexOf(current)
  const n = values.length
  const next =
    e.key === 'ArrowRight' || e.key === 'ArrowDown'
      ? (i + 1) % n
      : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
        ? (i - 1 + n) % n
        : e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? n - 1
            : -1
  if (next < 0) return
  e.preventDefault()
  choose(values[next]!)
  e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus()
}
