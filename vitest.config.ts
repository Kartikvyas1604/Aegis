import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Only unit-test app source. Anchor tests run via `npm run anchor:test`.
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'node',
  },
})
