import { useEffect, useState } from 'react';

// Delay only the indicator. Work, cancellation and navigation guards start immediately.
export function useLoadingStage(active: boolean) {
  const [stage, setStage] = useState<'pending' | 'inline' | 'full'>('pending');
  useEffect(() => {
    if (!active) return;
    const short = window.setTimeout(() => setStage('inline'), 160);
    const long = window.setTimeout(() => setStage('full'), 1000);
    return () => {
      window.clearTimeout(short);
      window.clearTimeout(long);
      setStage('pending');
    };
  }, [active]);
  return active ? stage : 'pending';
}
