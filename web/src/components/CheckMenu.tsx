import { useEffect, useRef, useState, type ReactNode } from 'react';
import { IconCheck } from './Icons';
import './CheckMenu.css';

/** A button with a short list under it, where what is chosen has a checkmark. */
export function CheckMenu<Key extends string>({
  label,
  icon,
  text,
  active = false,
  items,
  checked,
  multiple = false,
  onPick,
}: {
  /** What it is for, said by screen readers. */
  label: string;
  icon: ReactNode;
  text: string;
  /** Something other than the usual is chosen. */
  active?: boolean;
  items: readonly { key: Key; label: string }[];
  checked: (key: Key) => boolean;
  /** Several can be chosen: it stays open for the next. */
  multiple?: boolean;
  onPick: (key: Key) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="check-menu" ref={root}>
      <button
        ref={button}
        type="button"
        className={`btn btn-secondary check-menu-button${active ? ' is-active' : ''}`}
        aria-label={`${label}: ${text}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((shown) => !shown)}
      >
        {icon}
        <span className="check-menu-text">{text}</span>
      </button>
      {open && (
        <div className="check-menu-list" role="menu" aria-label={label}>
          {items.map((item) => (
            <button
              key={item.key}
              type="button"
              role={multiple ? 'menuitemcheckbox' : 'menuitemradio'}
              aria-checked={checked(item.key)}
              className="check-menu-item"
              onClick={() => {
                onPick(item.key);
                if (!multiple) setOpen(false);
              }}
            >
              <span className="check-menu-mark">{checked(item.key) && <IconCheck size={16} />}</span>
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
