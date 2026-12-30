import { defineConfig } from 'vitest/config'
// The suites share one database per run (pnpm test:db), so files run one after another.
export default defineConfig({ test: { include: ['test/**/*.test.ts'], fileParallelism: false } })
