import { useState, type ReactNode } from 'react';
import { accountTabKey, readStored, writeStored } from '../tabState';
import './reading.css';

export function ReadingDisclosure({
  label,
  children,
  className = '',
  preview,
  hidden = false,
  stateKey,
  onOpenChange,
}: {
  label: string;
  children: ReactNode;
  className?: string;
  preview?: ReactNode;
  hidden?: boolean;
  stateKey?: string;
  onOpenChange?: (open: boolean) => void;
}) {
  const scopedKey = stateKey && accountTabKey(stateKey);
  const [open, setOpen] = useState(() =>
    Boolean(scopedKey && readStored(scopedKey) === 'true'),
  );
  const [visited, setVisited] = useState(open);

  return (
    <>
      {!hidden && !open && preview}
      <details
        className={`p9-disclosure app-reading-disclosure ${className}`}
        hidden={hidden}
        open={open}
        onToggle={(event) => {
          const next = event.currentTarget.open;
          if (next === open) return;
          setOpen(next);
          if (next) setVisited(true);
          if (scopedKey) writeStored(scopedKey, next ? 'true' : '');
          onOpenChange?.(next);
        }}
      >
        <summary>{label}</summary>
        {visited && <div className="app-reading-content">{children}</div>}
      </details>
    </>
  );
}
