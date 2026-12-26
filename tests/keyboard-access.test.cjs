// Keyboard and screen-reader access to the controls that open things:
// uploading a file, opening a document from the Library, switching document
// tabs, going to a note, and the small "x" and menu controls in the sidebar.
// Before, these were plain elements with a click handler: a mouse could use
// them, Tab could not reach them and Enter did nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadSource } = require('./load-source.cjs');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');

// ── the helper ─────────────────────────────────────────────────────────────
test('pressable: Tab reaches the element, Enter and Space press it, other keys and keys from inside do not', () => {
  const { pressable } = loadSource('src/lib/a11y.ts');
  let pressed = 0;
  const props = pressable(() => { pressed += 1; });
  assert.equal(props.role, 'button');
  assert.equal(props.tabIndex, 0);

  const element = {};
  const key = (k, target = element) => {
    const event = { key: k, target, currentTarget: element, prevented: false, stopped: false,
      preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } };
    props.onKeyDown(event);
    return event;
  };
  for (const k of ['Enter', ' ']) {
    const before = pressed;
    const event = key(k);
    assert.equal(pressed, before + 1, JSON.stringify(k));
    assert.ok(event.prevented, 'Space must not scroll the page, Enter must not press something else');
    assert.ok(event.stopped, 'a button around it must not be pressed as well');
  }
  for (const k of ['Tab', 'Escape', 'a', 'ArrowDown']) {
    const before = pressed;
    const event = key(k);
    assert.equal(pressed, before, k);
    assert.equal(event.prevented, false, `${k} keeps its normal meaning`);
  }
  // Enter in a button or a text field inside the element belongs to that control.
  const before = pressed;
  const inner = key('Enter', { inner: true });
  assert.equal(pressed, before);
  assert.equal(inner.prevented, false);
});

// ── uploading ──────────────────────────────────────────────────────────────
test('the file dialog can be opened without a pointer, in both forms of the upload control', () => {
  const uploader = read('src/components/PDFUploader.tsx');
  // The small "Add file" control: its input takes focus (a display:none input cannot).
  const compact = uploader.slice(uploader.indexOf('if (compact)'), uploader.indexOf('className="animate-fade-in"'));
  assert.match(compact, /<label/);
  assert.match(compact, /multiple style=\{VISUALLY_HIDDEN\}/);
  assert.doesNotMatch(compact, /display: 'none'/);
  assert.match(uploader, /const VISUALLY_HIDDEN: React\.CSSProperties = \{[^}]*position: 'absolute'[^}]*width: 1, height: 1[^}]*opacity: 0/);
  assert.doesNotMatch(uploader.match(/const VISUALLY_HIDDEN[^;]*;/)[0], /display|visibility/, 'still focusable');
  assert.match(compact, /outline: inputFocused \? '2px solid var\(--accent\)' : 'none'/, 'and shows where the focus is');
  // The drop zone: reachable, pressable, and named.
  const zone = uploader.slice(uploader.indexOf('className="animate-fade-in"'));
  assert.match(zone, /onClick=\{\(\) => inputRef\.current\?\.click\(\)\}\s+role="button"\s+tabIndex=\{0\}\s+onKeyDown=\{\(e\) => \{\s+if \(e\.target !== e\.currentTarget \|\| \(e\.key !== 'Enter' && e\.key !== ' '\)\) return;\s+e\.preventDefault\(\);\s+inputRef\.current\?\.click\(\);\s+\}\}\s+aria-label="Add files: /);
  assert.match(zone, /<p role="alert"/, 'a refused file is announced');
});

// ── the Library ────────────────────────────────────────────────────────────
test('a document in the Library opens from the keyboard in both views, and its actions show when focus reaches them', () => {
  const library = read('src/app/(app)/library/page.tsx');
  for (const name of ['function DocCard(', 'function DocRow(']) {
    const start = library.indexOf(name);
    const body = library.slice(start, library.indexOf('\n}\n', start));
    assert.match(body, /<button\s+type="button"\s+className="text-button"\s+onClick=\{\(e\) => \{ e\.stopPropagation\(\); onOpen\(doc\); \}\}\s+aria-label=\{`Open \$\{doc\.name\}`\}/, name);
    assert.match(body, /onClick=\{\(\) => onOpen\(doc\)\}/, `${name}: the whole card still opens it for a mouse`);
  }
  assert.match(library, /\{\.\.\.pressable\(\(\) => \{ setFilterTag\(null\); setFilterFavorites\(false\); \}\)\}/, 'the "clear filter" x');
  const css = read('src/app/globals.css');
  assert.match(css, /\.opacity-0\.group-hover\\:opacity-100:focus-within \{ opacity: 1; \}/);
  assert.match(css, /\.text-button \{[^}]*appearance: none;[^}]*cursor: pointer;[^}]*\}/);
  assert.match(css, /\.text-button:focus-visible \{ outline: 2px solid var\(--accent\);/);
});

// ── document tabs ──────────────────────────────────────────────────────────
test('a document tab is a button: Enter opens it, Space moves it', () => {
  const tabs = read('src/components/DocTabsBar.tsx');
  assert.match(tabs, /<button\s+type="button"\s+ref=\{tabRef\}\s+\{\.\.\.tabAttributes\}\s+role="tab"\s+aria-selected=\{isActive\}/);
  assert.doesNotMatch(tabs, /<div\s+role="tab"/);
  // Enter must not start a drag, or it could never open a tab.
  assert.match(tabs, /keyboardCodes: \{ start: \['Space'\], cancel: \['Escape'\], end: \['Space', 'Enter', 'Tab'\] \}/);
  // The focusable element is the tab button, not the wrapper around tab and close button.
  const wrapper = tabs.slice(tabs.indexOf('function SortableTab('), tabs.indexOf('function TabVisual('));
  assert.match(wrapper, /setActivatorNodeRef/);
  assert.match(wrapper, /tabRef=\{setActivatorNodeRef\}\s+tabAttributes=\{attributes\}/);
  assert.doesNotMatch(wrapper, /\{\.\.\.attributes\}/);
  assert.match(wrapper, /\{\.\.\.listeners\}/, 'a pointer still drags the tab from anywhere on it');
  assert.match(read('src/app/globals.css'), /\.doc-tab-button:focus-visible \{ outline: 2px solid var\(--accent\); outline-offset: -2px;/);
});

// ── notes and the sidebar ──────────────────────────────────────────────────
test('notes, voice notes and the small sidebar controls can be reached and pressed', () => {
  const notes = read('src/components/NotesTabContent.tsx');
  assert.match(notes, /className="text-button"\s+onClick=\{\(e\) => \{ e\.stopPropagation\(\); onClick\(\); \}\}\s+aria-label=\{`Go to note: \$\{entry\.title\}`\}/);
  assert.match(notes, /className="text-button"\s+onClick=\{\(e\) => \{ e\.stopPropagation\(\); onClick\(\); \}\}\s+aria-label=\{`Go to voice note: \$\{entry\.preview\}`\}/);
  const sidebar = read('src/components/SidebarThumbnails.tsx');
  assert.match(sidebar, /\{\.\.\.pressable\(\(\) => onRemove\(doc\.id\)\)\}\s+aria-label=\{`Delete \$\{doc\.name\}`\}/);
  assert.match(sidebar, /\{\.\.\.pressable\(\(\) => onRemoveBookmark\?\.\(bm\.id\)\)\}\s+aria-label=\{`Remove bookmark \$\{bm\.label\}`\}/);
  assert.match(sidebar, /\{\.\.\.pressable\(\(\) => setOpenBlankMenuId\([^)]*\)\)\}\s+aria-label="Blank page options"\s+aria-haspopup="menu"\s+aria-expanded=/);
  assert.match(read('src/components/VoiceNotesSheet.tsx'), /\{\.\.\.pressable\(onToggle\)\}\s+aria-expanded=\{isOpen\}/);
});

// ── nothing new that only a mouse can use ──────────────────────────────────
test('no plain element with a click handler is left without a keyboard way, except the known backdrops and drawing surfaces', () => {
  // Places where a click on a plain element is right: the dark area behind a
  // dialog (Escape or the dialog's own buttons close it), surfaces that take a
  // position (where to put a note), and cards whose title is the real button.
  const allowed = {
    'src/app/(app)/library/page.tsx': 4,              // 2 dialog backdrops, card, row
    'src/app/(app)/workspace/HelpModal.tsx': 1,
    'src/app/(app)/workspace/page.tsx': 5,
    'src/app/(app)/workspace/ShareToCommunityModal.tsx': 1,
    'src/app/room/[roomId]/RoomClient.tsx': 2,
    'src/components/AnnotationBar.tsx': 1,            // not used anywhere
    'src/components/BottomPillBar.tsx': 3,
    'src/components/DrawingSheet.tsx': 1,             // not used anywhere
    'src/components/GlobalSearch.tsx': 1,
    'src/components/LeftRail.tsx': 1,
    'src/components/NotesTabContent.tsx': 2,          // cards; their titles are buttons
    'src/components/OnboardingTour.tsx': 1,
    'src/components/PDFScrollViewer.tsx': 2,          // the page surface (where a note goes)
    'src/components/ReportDialog.tsx': 1,
    'src/components/TextNotesLayer.tsx': 1,           // the page surface
  };
  const files = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full); else if (/\.tsx$/.test(entry.name)) files.push(full);
    }
  })(path.join(ROOT, 'src'));
  const found = {};
  const tag = /<(div|span|li|p|label|img|tr|td|section|article|h[1-6])\b([^<>]*?(?:\{[^{}]*(?:\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}[^{}]*)*\}[^<>]*?)*)>/g;
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    const name = path.relative(ROOT, file).replace(/\\/g, '/');
    for (const match of text.matchAll(tag)) {
      const attrs = match[2];
      if (!/\bonClick=/.test(attrs)) continue;
      const handler = (/onClick=\{([\s\S]*?)\}(?=\s|$)/.exec(attrs)?.[1] ?? '').replace(/\s+/g, ' ').trim();
      if (/^\((e|event)\) => (e|event)\.stopPropagation\(\)$/.test(handler)) continue;   // only shields what is behind it
      if (/role="(presentation|dialog)"/.test(attrs)) continue;
      const keyboard = /\{\.\.\.pressable\(/.test(attrs) || (/role="button"/.test(attrs) && /tabIndex/.test(attrs) && /onKeyDown/.test(attrs));
      if (keyboard) continue;
      found[name] = (found[name] ?? 0) + 1;
    }
  }
  assert.deepEqual(found, allowed, 'a new clickable element needs to be a <button>, or use pressable() from src/lib/a11y.ts');
});
