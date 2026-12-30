/**
 * Runs a config write, then a follow-up step. Once the write has happened the result is a success: a failing
 * follow-up only adds `note`, so the page never shows "failed" for a change that's already in the file.
 */
export async function writeThen<T>(
  write: () => Promise<T>,
  after: (() => Promise<void>) | undefined,
  onAfterError: (e: unknown) => void,
): Promise<{ ok: true; value: T; afterFailed: boolean } | { ok: false; error: unknown }> {
  let value: T
  try {
    value = await write()
  } catch (error) {
    return { ok: false, error }
  }
  try {
    await after?.()
    return { ok: true, value, afterFailed: false }
  } catch (e) {
    onAfterError(e)
    return { ok: true, value, afterFailed: true }
  }
}
