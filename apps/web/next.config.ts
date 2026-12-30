import type { NextConfig } from 'next'
import { join } from 'node:path'

/**
 * Cache Components is off on purpose: every Portalgoo page depends on the session, the live config and live data, so
 * there's no static shell worth prerendering (CLAUDE.md, "Next.js").
 */
const nextConfig: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: join(__dirname, '../..'),
  outputFileTracingIncludes: { '/*': ['../../themes/**/*'] },
  transpilePackages: ['@portalgoo/core', '@portalgoo/db', '@portalgoo/auth', '@portalgoo/integrations', '@portalgoo/importer-homepage', '@portalgoo/ui', '@portalgoo/plugins-bundled'],
  serverExternalPackages: ['better-sqlite3', 'pg', 'mysql2', 'pino', 'chokidar', 'kysely'],
  poweredByHeader: false,
  // The dev server only allows localhost by default; agents and scripts also open it at 127.0.0.1.
  allowedDevOrigins: ['127.0.0.1'],
  // Settings > Fonts uploads one WOFF2 (up to 2 MB) per server action.
  experimental: { serverActions: { bodySizeLimit: '3mb' } },
  turbopack: {
    root: join(__dirname, '../..'),
    rules: {
      '*.css': { loaders: ['@tailwindcss/turbopack'], as: '*.css' },
    },
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'same-origin' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        ],
      },
    ]
  },
}

export default nextConfig
