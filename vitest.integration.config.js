import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/firestore.integration.test.js'],
    hookTimeout: 30000,
    testTimeout: 30000,
  },
});
