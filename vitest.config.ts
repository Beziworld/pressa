import { getViteConfig } from 'astro/config';

export default getViteConfig({
  // @ts-expect-error The test section belongs to Vitest and is unknown to Astro's types.
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    fileParallelism: false,
    env: { DATA_DIR: './data/.test', APP_KEY: 'test-key' },
  },
});
