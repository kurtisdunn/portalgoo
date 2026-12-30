import { runtime } from '@/lib/server/runtime'

async function handle(req: Request) {
  const { auth } = await runtime()
  return auth.handler(req)
}
export { handle as GET, handle as POST }
