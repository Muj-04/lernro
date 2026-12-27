// Dialogs behave as dialogs for a keyboard (focus in, Tab kept inside, Escape,
// focus back), and the workspace's shortcuts do not take keys that belong to
// the control in focus. Single-letter shortcuts can be switched off.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadSource } = require('./load-source.cjs');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');

/** A stand-in element: `matches` lists the selectors' parts it or an ancestor satisfies. */
const element = (tagName, { inside = [], editable = false } = {}) => ({
  tagName,
  isContentEditable: editable,
  closest: (selector) => selector.split(',').map((part) => part.trim()).some((part) => inside.includes(part)) || null,
});

test('keys typed into a field are never shortcuts', () => {
  const { isTypingTarget } = loadSource('src/lib/shortcutScope.ts');
  for (const tag of ['INPUT', 'TEXTAREA', 'SELECT', 'input']) assert.equal(isTypingTarget(element(tag)), true, tag);
  assert.equal(isTypingTarget(element('DIV', { editable: true })), true);
  assert.equal(isTypingTarget(element('SPAN', { inside: ['[contenteditable="true"]'] })), true);
  assert.equal(isTypingTarget(element('DIV', { inside: ['[role="textbox"]'] })), true);
  assert.equal(isTypingTarget(element('BUTTON')), false);
  assert.equal(isTypingTarget(element('CANVAS')), false);
  assert.equal(isTypingTarget(null), false);
  assert.equal(isTypingTarget(undefined), false);
});

test('Space presses the button it is on; arrows move within tabs, sliders and menus', () => {
  const { spaceBelongsToTarget, arrowsBelongToTarget, isInsideDialog } = loadSource('src/lib/shortcutScope.ts');
  assert.equal(spaceBelongsToTarget(element('BUTTON', { inside: ['button'] })), true);
  assert.equal(spaceBelongsToTarget(element('SPAN', { inside: ['[role="button"]'] })), true);
  assert.equal(spaceBelongsToTarget(element('BUTTON', { inside: ['button', '[role="tab"]'] })), true);
  assert.equal(spaceBelongsToTarget(element('A', { inside: ['a[href]'] })), true);
  assert.equal(spaceBelongsToTarget(element('BODY')), false, 'on the page itself Space is the shortcut');
  assert.equal(spaceBelongsToTarget(element('CANVAS')), false);

  assert.equal(arrowsBelongToTarget(element('BUTTON', { inside: ['button', '[role="tab"]'] })), true, 'a tab being reordered');
  assert.equal(arrowsBelongToTarget(element('DIV', { inside: ['[role="slider"]'] })), true);
  assert.equal(arrowsBelongToTarget(element('DIV', { inside: ['[role="menu"]'] })), true);
  assert.equal(arrowsBelongToTarget(element('BUTTON', { inside: ['button'] })), false, 'on an ordinary button arrows still turn the page');
  assert.equal(arrowsBelongToTarget(element('BODY')), false);

  assert.equal(isInsideDialog(element('BUTTON', { inside: ['button', '[role="dialog"]'] })), true);
  assert.equal(isInsideDialog(element('BUTTON', { inside: ['[role="alertdialog"]'] })), true);
  assert.equal(isInsideDialog(element('BODY')), false);
});

test('single-key shortcuts are on by default and can be switched off on this device', (t) => {
  const store = new Map();
  const previous = global.localStorage;
  global.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  t.after(() => { if (previous === undefined) delete global.localStorage; else global.localStorage = previous; });
  const scope = loadSource('src/lib/shortcutScope.ts');
  assert.equal(scope.singleKeyShortcutsEnabled(), true);
  scope.setSingleKeyShortcutsEnabled(false);
  assert.equal(store.get(scope.SINGLE_KEY_SHORTCUTS_KEY), 'off');
  assert.equal(scope.singleKeyShortcutsEnabled(), false);
  scope.setSingleKeyShortcutsEnabled(true);
  assert.equal(store.size, 0, 'the default leaves nothing stored');
  assert.equal(scope.singleKeyShortcutsEnabled(), true);
  // Storage that throws (private mode) leaves them on and does not break.
  global.localStorage = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } };
  assert.equal(scope.singleKeyShortcutsEnabled(), true);
  scope.setSingleKeyShortcutsEnabled(false);
});

test('the workspace asks these rules before it takes a key', () => {
  const page = read('src/app/(app)/workspace/page.tsx');
  const handler = page.slice(page.indexOf('const down = (e: KeyboardEvent) => {'), page.indexOf("window.addEventListener('keydown', down)"));
  assert.match(handler, /const inInput = isTypingTarget\(e\.target\);/);
  // A dialog in front: nothing behind it reacts, and this comes before any shortcut.
  const dialogGuard = handler.indexOf(`if (isInsideDialog(e.target) || document.querySelector('[aria-modal="true"]')) return;`);
  assert.ok(dialogGuard > 0 && dialogGuard < handler.indexOf("e.key === 'Escape'"), 'the dialog guard comes first');
  assert.match(handler, /if \(!arrowsBelongToTarget\(e\.target\)\) \{\s+if \(e\.key === 'ArrowRight'\) \{ goVirtualNext\(\); return; \}\s+if \(e\.key === 'ArrowLeft'\)  \{ goVirtualPrev\(\); return; \}\s+\}/);
  assert.match(handler, /if \(!e\.ctrlKey && !e\.metaKey && !e\.altKey && singleKeyShortcutsEnabled\(\)\) \{/);
  assert.match(handler, /if \(e\.key === ' ' && !spaceBelongsToTarget\(e\.target\)\) \{\s+e\.preventDefault\(\);/);
  // Space is not swallowed anywhere else in the handler.
  assert.equal((handler.match(/e\.key === ' '/g) ?? []).length, 1);

  const flashcards = read('src/app/(app)/flashcards/page.tsx');
  assert.match(flashcards, /if \(isTypingTarget\(e\.target\) \|\| isInsideDialog\(e\.target\)\) return;\s+if \(e\.code === 'Space'\) \{ if \(spaceBelongsToTarget\(e\.target\)\) return; e\.preventDefault\(\);/);
});

test('every dialog made modal here has the keyboard behaviour inside it', () => {
  for (const file of ['src/features/settings/ConfirmModal.tsx', 'src/app/(app)/workspace/HelpModal.tsx', 'src/app/(app)/workspace/page.tsx']) {
    const source = read(file);
    const panels = [...source.matchAll(/role="(?:alert)?dialog" aria-modal="true"/g)];
    assert.ok(panels.length > 0, file);
    for (const panel of panels) {
      const after = source.slice(panel.index, panel.index + 900);
      assert.match(after, /<DialogKeys /, `${file}: the panel at ${panel.index} has <DialogKeys>`);
      assert.match(source.slice(panel.index, panel.index + 160), /aria-label(ledby)?=/, `${file}: the panel at ${panel.index} has a name`);
    }
  }
  assert.equal((read('src/app/(app)/workspace/page.tsx').match(/<DialogKeys /g) ?? []).length, 4);

  // The confirm dialog: Escape cancels (not while it is working), and Cancel comes before the destructive button.
  const confirm = read('src/features/settings/ConfirmModal.tsx');
  assert.match(confirm, /<DialogKeys onClose=\{loading \? undefined : onCancel\} \/>/);
  assert.ok(confirm.indexOf('<GhostBtn onClick={onCancel}') < confirm.indexOf('onClick={onConfirm}'), 'focus starts on Cancel');
  assert.match(confirm, /role="alertdialog" aria-modal="true" aria-labelledby="confirm-modal-title" aria-describedby="confirm-modal-body"/);
});

test('the dialog behaviour: focus in and back, Tab kept inside, Escape handled once', () => {
  const keys = read('src/components/DialogKeys.tsx');
  assert.match(keys, /const opener = document\.activeElement instanceof HTMLElement \? document\.activeElement : null;/);
  assert.match(keys, /if \(opener && opener\.isConnected\) opener\.focus\(/);
  assert.match(keys, /if \(event\.key === 'Escape'\) \{\s+if \(!close\.current\) return;\s+event\.stopPropagation\(\);\s+close\.current\(\);/);
  assert.match(keys, /if \(event\.shiftKey && \(active === first \|\| !panel\.contains\(active\)\)\) \{ event\.preventDefault\(\); last\.focus\(\); \}/);
  assert.match(keys, /else if \(!event\.shiftKey && \(active === last \|\| !panel\.contains\(active\)\)\) \{ event\.preventDefault\(\); first\.focus\(\); \}/);
});

test('the setting is offered in Settings, in both languages', () => {
  const section = read('src/features/settings/WorkspaceSection.tsx');
  assert.match(section, /<Chip active=\{singleKeys\} onClick=\{\(\) => changeSingleKeys\(true\)\}>/);
  assert.match(section, /<Chip active=\{!singleKeys\} onClick=\{\(\) => changeSingleKeys\(false\)\}>/);
  const i18n = read('src/lib/i18n.ts');
  for (const key of ['set_ws_single_keys', 'set_ws_single_keys_on', 'set_ws_single_keys_off', 'set_ws_single_keys_hint']) {
    assert.equal((i18n.match(new RegExp(`^  ${key}: `, 'gm')) ?? []).length, 2, key);
  }
});
