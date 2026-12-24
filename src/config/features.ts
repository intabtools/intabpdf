// Explicit build-time feature flags for the PDF Editor.
// Never enables unrelated dev tools, debug UI, or relaxed security policies.

/** True in local dev or when VITE_ENABLE_EDITOR=true (e.g. Cloudflare testing branch). */
export const EDITOR_ENABLED: boolean =
  import.meta.env.DEV || import.meta.env.VITE_ENABLE_EDITOR === 'true';

/** True only for an explicitly approved public web release that indexes /editor. */
export const PUBLIC_EDITOR_ENABLED: boolean =
  import.meta.env.VITE_ENABLE_EDITOR === 'true' && import.meta.env.VITE_INDEX_EDITOR === 'true';
