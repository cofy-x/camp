import { useId } from 'react';
import type {
  ComponentProps,
  CSSProperties,
  InputHTMLAttributes,
  ProgressHTMLAttributes,
  ReactNode,
} from 'react';

export { Select } from './select';
export { PixelIcon } from './pixelIcons';

/** A compact identity frame; applications own image URLs and identity labels. */
export function Avatar({
  src,
  size = 32,
  children,
}: {
  src?: string;
  size?: number;
  children?: ReactNode;
}) {
  return (
    <span
      className="p9-avatar"
      style={{ '--p9-avatar-size': `${size}px` } as CSSProperties}
      aria-hidden="true"
    >
      {src ? <img src={src} alt="" draggable={false} /> : children}
    </span>
  );
}

export function Button({
  primary = false,
  variant = 'raised',
  className = '',
  children,
  onPointerDown,
  onClick,
  ...props
}: ComponentProps<'button'> & {
  primary?: boolean;
  variant?: 'raised' | 'text';
}) {
  return (
    <button
      type="button"
      className={`p9-button ${variant === 'text' ? 'p9-text-action' : primary ? 'p9-default' : ''} ${className}`}
      {...props}
      onPointerDown={(event) => {
        // Safari does not focus buttons on pointer activation. Modal openers must
        // have a stable focus target before their click handler opens the dialog.
        if (event.button === 0)
          event.currentTarget.focus({ preventScroll: true });
        onPointerDown?.(event);
      }}
      onClick={(event) => {
        // WebKit's intervening native mousedown can undo pointerdown focus.
        // Reaffirm it at activation, before application code opens a modal/menu.
        event.currentTarget.focus({ preventScroll: true });
        onClick?.(event);
      }}
    >
      {children}
    </button>
  );
}

export function Field({
  label,
  className = '',
  id,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label?: ReactNode }) {
  const generated = useId();
  const inputId = id || generated;
  const input = (
    <input id={inputId} className={`p9-field ${className}`} {...props} />
  );
  return label ? (
    <label className="p9-field-label" htmlFor={inputId}>
      {label}
      {input}
    </label>
  ) : (
    input
  );
}

export function Checkbox({
  children,
  label,
  className = '',
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & {
  label?: ReactNode;
}) {
  return (
    <label className={`p9-checkbox ${className}`}>
      <input type="checkbox" {...props} />
      <span>{label ?? children}</span>
    </label>
  );
}

export function Radio({
  children,
  label,
  className = '',
  onKeyDown,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & {
  label?: ReactNode;
}) {
  return (
    <label className={`p9-radio ${className}`}>
      <input
        type="radio"
        {...props}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (
            event.defaultPrevented ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(
              event.key,
            )
          )
            return;
          const input = event.currentTarget;
          if (!input.name || input.matches(':disabled')) return;
          // Own arrow navigation so wrapping is consistent across browsers.
          const root = input.getRootNode() as ParentNode;
          const group = Array.from(
            root.querySelectorAll<HTMLInputElement>(
              'input[type="radio"]:enabled',
            ),
          ).filter(
            (radio) =>
              radio.name === input.name &&
              radio.form === input.form &&
              radio.getClientRects().length > 0 &&
              getComputedStyle(radio).visibility === 'visible' &&
              !radio.closest('[inert]'),
          );
          const index = group.indexOf(input);
          if (index < 0) return;
          const direction = ['ArrowRight', 'ArrowDown'].includes(event.key)
            ? 1
            : -1;
          const target =
            group[(index + direction + group.length) % group.length];
          event.preventDefault();
          target.focus();
          if (target !== input) target.click();
        }}
      />
      <span>{label ?? children}</span>
    </label>
  );
}

export function Progress({
  label,
  id,
  className = '',
  ...props
}: ProgressHTMLAttributes<HTMLProgressElement> & { label: ReactNode }) {
  const generated = useId();
  const progressId = id || generated;
  return (
    <label className="p9-progress-label" htmlFor={progressId}>
      <span>{label}</span>
      <progress
        id={progressId}
        className={`p9-progress ${className}`}
        {...props}
      />
    </label>
  );
}

export function Tabs({
  tabs,
  value,
  onChange,
  children,
  label = 'Tabs',
  variant = 'boxed',
}: {
  tabs: {
    id: string;
    label: string;
    content?: ReactNode;
    disabled?: boolean;
  }[];
  value: string;
  onChange: (id: string) => void;
  children?: ReactNode;
  label?: string;
  variant?: 'boxed' | 'flat';
}) {
  const prefix = useId();
  return (
    <div className={variant === 'flat' ? 'p9-tabs p9-tabs-flat' : 'p9-tabs'}>
      <div
        role="tablist"
        aria-label={label}
        className="p9-tab-list"
        onKeyDown={(event) => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key))
            return;
          event.preventDefault();
          const available = tabs.filter((tab) => !tab.disabled);
          if (!available.length) return;
          const current = available.findIndex((tab) => tab.id === value);
          const index =
            event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? available.length - 1
                : (current +
                    (event.key === 'ArrowRight' ? 1 : -1) +
                    available.length) %
                  available.length;
          const next = available[index];
          if (next) {
            onChange(next.id);
            document.getElementById(`${prefix}-${next.id}`)?.focus();
          }
        }}
      >
        {tabs.map((tab) => (
          <button
            type="button"
            id={`${prefix}-${tab.id}`}
            key={tab.id}
            role="tab"
            disabled={tab.disabled}
            aria-selected={tab.id === value}
            aria-controls={`${prefix}-panel`}
            tabIndex={tab.id === value ? 0 : -1}
            onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true });
              onChange(tab.id);
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div
        id={`${prefix}-panel`}
        role="tabpanel"
        aria-labelledby={`${prefix}-${value}`}
        className="p9-tab-panel"
        tabIndex={variant === 'flat' ? 0 : undefined}
      >
        {tabs.find((tab) => tab.id === value)?.content ?? children}
      </div>
    </div>
  );
}

export function StatusBar({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div role="status" className={`p9-status ${className}`}>
      {children}
    </div>
  );
}
