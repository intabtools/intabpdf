// Explicit build-time feature flags for the PDF Editor.
// Never enables unrelated dev tools, debug UI, or relaxed security policies.

/** True in standard 2.5.0+ builds across web, desktop, and Android unless explicitly disabled. */
export const EDITOR_ENABLED: boolean =
  import.meta.env.VITE_ENABLE_EDITOR !== 'false';

/** True for public web builds unless explicitly disabled; preview branches stay noindex in prerender.tsx. */
export const PUBLIC_EDITOR_ENABLED: boolean =
  EDITOR_ENABLED && import.meta.env.VITE_INDEX_EDITOR !== 'false';
