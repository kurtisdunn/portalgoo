import { defineConfig } from 'vitest/config'
// Each test starts the CLI as its own process through tsx, which takes seconds on a busy CI runner.
export default defineConfig({ test: { include: ['test/**/*.test.ts'], testTimeout: 60_000 } })
