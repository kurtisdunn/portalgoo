import { defineConfig } from 'vitest/config'
// Files share one database per run (Postgres and MySQL in test:db), so they run one after another.
export default defineConfig({ test: { include: ['test/**/*.test.ts'], fileParallelism: false } })
