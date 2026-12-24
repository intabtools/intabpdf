import { describe, expect, it } from 'vitest';
import { EDITOR_ENABLED, PUBLIC_EDITOR_ENABLED } from './features';

describe('editor feature flags', () => {
  it('keeps public editor indexing disabled unless both explicit flags are true', () => {
    const expectedPublic =
      import.meta.env.VITE_ENABLE_EDITOR === 'true' &&
      import.meta.env.VITE_INDEX_EDITOR === 'true';
    expect(PUBLIC_EDITOR_ENABLED).toBe(expectedPublic);
    expect(PUBLIC_EDITOR_ENABLED).toBe(false);
  });

  it('derives runtime editor availability strictly from DEV or VITE_ENABLE_EDITOR', () => {
    expect(EDITOR_ENABLED).toBe(
      Boolean(import.meta.env.DEV || import.meta.env.VITE_ENABLE_EDITOR === 'true')
    );
  });
});
