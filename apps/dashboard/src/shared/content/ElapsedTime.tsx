import { useOptionalReadVisibility } from '../reads/useRead';
import { useElapsedLabel } from './useElapsed';

export function ElapsedTime({
  startedAt,
  active,
  prefix = '',
  className,
}: {
  startedAt?: string;
  active: boolean;
  prefix?: string;
  className?: string;
}) {
  const visible = useOptionalReadVisibility();
  const label = useElapsedLabel(startedAt, active && visible);
  if (!label) return null;
  return (
    <span className={className} aria-live="off">
      {prefix}
      {label}
    </span>
  );
}
