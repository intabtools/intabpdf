import { describe, expect, it } from 'vitest';
import { EDITOR_ENABLED, PUBLIC_EDITOR_ENABLED } from './features';

describe('editor feature flags', () => {
  it('enables public editor indexing by default in 2.5.0 unless explicitly disabled', () => {
    const expectedEditor = import.meta.env.VITE_ENABLE_EDITOR !== 'false';
    const expectedPublic =
      expectedEditor && import.meta.env.VITE_INDEX_EDITOR !== 'false';
    expect(EDITOR_ENABLED).toBe(expectedEditor);
    expect(PUBLIC_EDITOR_ENABLED).toBe(expectedPublic);
    expect(EDITOR_ENABLED).toBe(true);
    expect(PUBLIC_EDITOR_ENABLED).toBe(true);
  });
});
