'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { TAB_LABEL, TABS, type Tab } from '@/lib/hunt';

interface TabSelectProps {
  current: Tab;
  /** What each tab is for, shown under its name in the menu. */
  titles: Record<Tab, string>;
  /** True while a search is running; the switch is locked then. */
  disabled: boolean;
  onSelect: (tab: Tab) => void;
}

/**
 * Which section of the reliquary you are stood in, as a dropdown.
 *
 * The sections used to be a strip of buttons, but three of them plus the
 * wordmark crowded the one bar that never moves. A dropdown keeps the current
 * section legible in the chrome and puts the full descriptions — what each
 * section is *for* — inside the menu, where there is room to say it.
 *
 * The menu renders in a portal at the body, not inside the bar. The bar is
 * pinned above the workspace with its own stacking context, and a menu drawn
 * inside it cannot rise over the rail and canvas; at the body it always can.
 * The position is measured from the trigger, because a portal loses the
 * trigger's own placement.
 */
export function TabSelect({ current, titles, disabled, onSelect }: TabSelectProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  /** Anchor the menu just under the trigger, in viewport coordinates. */
  const place = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) setPos({ top: rect.bottom + 4, left: rect.left });
  };

  // Keep the menu under its trigger if the window moves under it. The bar is
  // fixed in practice, but a resize or a zoom can still shift the anchor.
  useEffect(() => {
    if (!open) return;
    const onReflow = () => place();
    window.addEventListener('resize', onReflow);
    window.addEventListener('scroll', onReflow, true);
    return () => {
      window.removeEventListener('resize', onReflow);
      window.removeEventListener('scroll', onReflow, true);
    };
  }, [open]);

  // Dismiss on a click outside both the trigger and the menu, or on Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="tabselect">
      <button
        ref={triggerRef}
        type="button"
        className={`tabselect__trigger${open ? ' tabselect__trigger--on' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Section: ${TAB_LABEL[current]}`}
        disabled={disabled}
        onClick={() => {
          if (!open) place();
          setOpen((value) => !value);
        }}
      >
        <span className="tabselect__label">{TAB_LABEL[current]}</span>
        <span className="tabselect__caret" aria-hidden="true">
          ▾
        </span>
      </button>

      {open &&
        pos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            className="tabselect__menu"
            style={{ top: pos.top, left: pos.left }}
            role="listbox"
            aria-label="Section"
          >
            {TABS.map((id) => (
              <button
                key={id}
                type="button"
                role="option"
                aria-selected={id === current}
                className={`tabselect__item${id === current ? ' tabselect__item--on' : ''}`}
                onClick={() => {
                  setOpen(false);
                  onSelect(id);
                }}
              >
                <span className="tabselect__name">{TAB_LABEL[id]}</span>
                <span className="tabselect__note">{titles[id]}</span>
              </button>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
