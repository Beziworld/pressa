import { getViteConfig } from 'astro/config';

export default getViteConfig({
  // @ts-expect-error The test section belongs to Vitest and is unknown to Astro's types.
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    fileParallelism: false,
    // Making every table anew on a database server takes seconds on a small machine.
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: { DATA_DIR: process.env.TEST_DATA ?? './data/.test', APP_KEY: 'test-key' },
  },
});
