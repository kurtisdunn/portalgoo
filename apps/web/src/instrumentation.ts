/** Runs once when the server starts: connects, migrates the database and loads the config before any request. */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { runtime } = await import('./lib/server/runtime')
    // A throw here would stop Next.js serving anything until the process restarts. Log it instead: runtime() forgets
    // a failed start, so the next request tries again (and shows the error until it works).
    await runtime().catch((e: unknown) => console.error('portalgoo: could not start; the next request tries again', e))
  }
}
