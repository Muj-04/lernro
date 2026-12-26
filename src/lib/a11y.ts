import type { KeyboardEvent } from 'react';

/**
 * Props that let a non-button element be reached with Tab and pressed with
 * Enter or Space, and announce it as a button. For elements that cannot be a
 * real <button> (a drop zone, a control that sits inside another button).
 * Keys pressed in a control inside the element are left to that control.
 */
export function pressable(activate: () => void) {
  return {
    role: 'button' as const,
    tabIndex: 0,
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.target !== event.currentTarget) return;
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      event.stopPropagation();
      activate();
    },
  };
}
