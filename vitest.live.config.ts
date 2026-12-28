import { getViteConfig } from 'astro/config';

/** Tests that talk to the test systems of payment operators. They run before every release and not with the others. */
export default getViteConfig({
  // @ts-expect-error The test section belongs to Vitest and is unknown to Astro's types.
  test: {
    include: ['tests/live/*.live.ts'],
    environment: 'node',
    fileParallelism: false,
    retry: 2,
    testTimeout: 60_000,
    env: { DATA_DIR: process.env.TEST_DATA ?? './data/.test-live', APP_KEY: 'test-key', SITE_URL: 'https://shop.example.com' },
  },
});
