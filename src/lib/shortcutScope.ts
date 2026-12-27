// When a keyboard shortcut of the workspace may run, judged from where the
// key was pressed. Plain functions over the pressed element, so they can be
// tested without a browser.

/** The part of an element these rules need. */
export interface KeyTarget {
  tagName?: string;
  isContentEditable?: boolean;
  closest?: (selector: string) => unknown;
}

const asTarget = (target: unknown): KeyTarget | null =>
  target && typeof target === 'object' ? target as KeyTarget : null;

/** Somewhere text is typed or a value is picked: no shortcut may take the key. */
export function isTypingTarget(target: unknown): boolean {
  const el = asTarget(target);
  if (!el) return false;
  const tag = (el.tagName ?? '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  return Boolean(el.closest?.('[contenteditable="true"], [contenteditable=""], [role="textbox"], [role="combobox"]'));
}

/** Inside a dialog: the page behind it must not react to keys. */
export function isInsideDialog(target: unknown): boolean {
  return Boolean(asTarget(target)?.closest?.('[role="dialog"], [role="alertdialog"]'));
}

/** Controls that Space presses. Taking Space away from them leaves a keyboard user unable to press them. */
const SPACE_OWNERS = 'button, a[href], summary, [role="button"], [role="tab"], [role="menuitem"], [role="option"], [role="checkbox"], [role="switch"], [role="radio"], [role="link"]';
export function spaceBelongsToTarget(target: unknown): boolean {
  return Boolean(asTarget(target)?.closest?.(SPACE_OWNERS));
}

/** Controls that the arrow keys move within (tabs being reordered, sliders, menus, lists). */
const ARROW_OWNERS = '[role="tab"], [role="tablist"], [role="slider"], [role="radio"], [role="radiogroup"], [role="menu"], [role="menuitem"], [role="listbox"], [role="option"], [role="tree"], [role="grid"]';
export function arrowsBelongToTarget(target: unknown): boolean {
  return Boolean(asTarget(target)?.closest?.(ARROW_OWNERS));
}

// ── the setting ────────────────────────────────────────────────────────────
// Shortcuts made of one letter (P, M, H, E, C, N) fire on a stray key press
// and for people who use speech input. They can be switched off, on this
// device (WCAG 2.1.4). Shortcuts with Ctrl or Cmd are not affected.
export const SINGLE_KEY_SHORTCUTS_KEY = 'studysync_single_key_shortcuts';

export function singleKeyShortcutsEnabled(): boolean {
  try { return typeof localStorage === 'undefined' || localStorage.getItem(SINGLE_KEY_SHORTCUTS_KEY) !== 'off'; }
  catch { return true; }
}

export function setSingleKeyShortcutsEnabled(enabled: boolean): void {
  try {
    if (enabled) localStorage.removeItem(SINGLE_KEY_SHORTCUTS_KEY);
    else localStorage.setItem(SINGLE_KEY_SHORTCUTS_KEY, 'off');
  } catch { /* storage is unavailable: the default (on) stays */ }
}
