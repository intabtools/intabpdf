import { configDefaults, defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

export default defineConfig((env) => {
  const baseConfig = typeof viteConfig === 'function' ? viteConfig(env) : viteConfig;
  return mergeConfig(baseConfig, {
    test: {
      exclude: [
        ...configDefaults.exclude,
        '**/dist/**',
        '**/e2e/**',
        '**/.{idea,cache,output,temp}/**',
        'scratch/**',
      ],
    },
  });
});
