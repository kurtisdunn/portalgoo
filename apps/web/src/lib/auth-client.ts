import { createAuthClient } from 'better-auth/react'

/** Browser side of Better Auth. Sign-in goes through the HTTP handler, so its rate limit applies. */
export const authClient = createAuthClient({ basePath: '/api/auth' })
