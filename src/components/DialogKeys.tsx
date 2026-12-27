'use client';
import { useEffect, useRef } from 'react';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * What a dialog owes a keyboard and a screen reader, for the panel it is put
 * in (the nearest element with role="dialog"):
 * - focus moves into the dialog when it opens, and back to where it was when
 *   it closes;
 * - Tab and Shift+Tab stay inside it;
 * - Escape closes it (when onClose is given), and the page behind does not
 *   also react to that key.
 * Renders nothing visible.
 */
export function DialogKeys({ onClose }: { onClose?: () => void }) {
  const marker = useRef<HTMLSpanElement>(null);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });

  useEffect(() => {
    const panel = marker.current?.closest<HTMLElement>('[role="dialog"], [role="alertdialog"]');
    if (!panel) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const visible = () => [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);

    if (!panel.contains(document.activeElement)) {
      const first = panel.querySelector<HTMLElement>('[data-autofocus]') ?? visible()[0];
      if (first) first.focus({ preventScroll: true });
      else { panel.tabIndex = -1; panel.focus({ preventScroll: true }); }
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (!close.current) return;
        event.stopPropagation();
        close.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = visible();
      if (items.length === 0) { event.preventDefault(); return; }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !panel.contains(active))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (active === last || !panel.contains(active))) { event.preventDefault(); first.focus(); }
    };
    panel.addEventListener('keydown', onKeyDown);
    return () => {
      panel.removeEventListener('keydown', onKeyDown);
      if (opener && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  return <span ref={marker} hidden />;
}
