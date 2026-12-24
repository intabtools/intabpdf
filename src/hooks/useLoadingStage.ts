import { useEffect, useState } from 'react';

export type LoadingStage = 'pending' | 'full';

// Anti-flash delay only; work, cancellation and navigation guards start immediately.
// Once feedback becomes necessary, transition directly to the full-screen loader.
export const LOADING_ANTI_FLASH_DELAY_MS = 160;

export function useLoadingStage(active: boolean): LoadingStage {
  const [stage, setStage] = useState<LoadingStage>('pending');
  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => setStage('full'), LOADING_ANTI_FLASH_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      setStage('pending');
    };
  }, [active]);
  return active ? stage : 'pending';
}
