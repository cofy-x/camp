import { useEffect, useState } from 'react';

export function formatElapsed(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  const secs = total % 60;
  if (minutes < 60) return `${minutes}m ${String(secs).padStart(2, '0')}s`;
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${hours}h ${mins}m`;
}

export function useElapsedLabel(startedAt?: string, active = false): string {
  const [now, setNow] = useState(() => Date.now());
  const parsed = startedAt ? Date.parse(startedAt) : NaN;
  const valid = active && Number.isFinite(parsed);

  useEffect(() => {
    if (!valid) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [valid, parsed]);

  if (!valid) return '';
  return formatElapsed((now - parsed) / 1000);
}
