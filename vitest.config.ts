import { configDefaults, defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

export default defineConfig((env) => {
  const baseConfig = typeof viteConfig === 'function' ? viteConfig(env) : viteConfig;
  return mergeConfig(baseConfig, {
    test: {
      setupFiles: ['./vitest.setup.ts'],
      exclude: [
        ...configDefaults.exclude,
        '**/dist/**',
        '**/e2e/**',
        '**/.{idea,cache,output,temp}/**',
        'artifacts/**',
        'scratch/**',
      ],
    },
  });
});
