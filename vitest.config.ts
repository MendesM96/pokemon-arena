import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['shared/test/**/*.test.ts', 'server/test/**/*.test.ts', 'client/test/**/*.test.ts'],
    environment: 'node',
    // The rarity suite's 150-seed bot-team loop needs >5s on slower machines; a 5s default
    // turned it into a machine-dependent flake.
    testTimeout: 15_000,
  },
});
