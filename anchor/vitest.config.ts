import { defineConfig } from 'vitest/config'

/**
 * Anchor workspace test config — picks up the AEGIS adversarial suite in
 * `tests/` regardless of file naming (Anchor.toml's test script runs this).
 */
export default defineConfig({
  test: {
    include: ['tests/**/*.ts'],
    exclude: ['tests/create-funded-signer.ts', 'tests/precompiles.ts', 'tests/p256.ts', 'tests/debug-*.ts'],
    testTimeout: 180_000,
    hookTimeout: 120_000,
  },
})
