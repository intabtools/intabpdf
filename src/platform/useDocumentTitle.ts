import { useLayoutEffect } from 'react';

export function documentBasename(name: string) {
  // Never transfer a path, control characters or directional overrides.
  const base = name.split(/[\\/]/).pop()?.replace(/[\p{Cc}\p{Bidi_Control}]/gu, '').trim();
  if (!base || base === '.' || base === '..') return 'document.pdf';
  if (base.length <= 512) return base;
  const chars = Array.from(base);
  return chars.slice(0, 211).join('') + '…' + chars.slice(-44).join('');
}

export function useDocumentTitle(workspace: 'viewer' | 'editor', name: string, dirty = false) {
  const update = typeof window !== 'undefined' && window.intab?.setDocumentState;
  useLayoutEffect(() => {
    if (!update) return;
    if (!name) update({ workspace: 'none' });
    else if (workspace === 'editor') update({ workspace, name: documentBasename(name), dirty });
    else update({ workspace, name: documentBasename(name) });
  }, [update, workspace, name, dirty]);
  useLayoutEffect(() => () => {
    if (update) update({ workspace: 'none' });
  }, [update]);
  return !!update;
}
