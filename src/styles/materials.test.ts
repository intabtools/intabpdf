import { expect, it } from 'vitest';
import { build } from 'vite';
import { resolve } from 'node:path';

it('ships the standard backdrop filter on small frosted surfaces after CSS optimization', async () => {
  // Checking source or dev styles misses Lightning CSS dropping the standard property.
  const output = await build({
    logLevel: 'silent',
    build: {
      write: false,
      rollupOptions: { input: [resolve('src/styles/materials.css'), resolve('src/styles/web.css')] },
    },
  });
  if (!('output' in output)) throw new Error('Expected one production build');
  const assets = output.output.filter(file => file.type === 'asset' && file.fileName.endsWith('.css'));
  const rules = assets.flatMap(file => file.type === 'asset' ? String(file.source).split('}') : []);
  expect(rules.some(rule => rule.includes('.wh{') && /[;{]\s*backdrop-filter:\s*blur\(10px\)/.test(rule))).toBe(true);
  for (const selector of ['.select-field-menu', '.intab-toast']) {
    expect(rules.some(rule => rule.includes(selector) && /[;{]\s*backdrop-filter:\s*blur\(12px\)/.test(rule))).toBe(true);
  }
});
