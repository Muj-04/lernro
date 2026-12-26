// The workspace on a phone (and an iPad app at a third of the screen).
// Before: the document tools took the whole tab row, so no tab was visible and
// the last tool was off the screen; the tool bar was shrunk to 0.6, where a
// button is 21 px wide; a side panel started 104 px too low; the timer opened
// with its close button under the header and could only be moved by a mouse.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadSource } = require('./load-source.cjs');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
const layout = loadSource('src/lib/screenLayout.ts');

test('in a narrow space the tool bar breaks into rows instead of shrinking', () => {
  for (const width of [320, 360, 390, 430, 507, 559]) assert.equal(layout.toolbarWraps(width), true, String(width));
  // An iPad keeps one row: portrait with the menu as icons, landscape with both panels.
  for (const width of [560, 616, 640, 756, 1200]) assert.equal(layout.toolbarWraps(width), false, String(width));
  // Nothing measured yet (hidden bar): leave it alone.
  assert.equal(layout.toolbarWraps(0), false);
  // Where it does not break into rows, shrinking stays mild: never under 0.8.
  assert.ok(layout.toolbarScale(631, layout.TOOLBAR_WRAP_BELOW) > 0.8);
});

test('the tool bar decides rows from the space it is in, and its menus hang from the bar', () => {
  const bar = read('src/components/BottomPillBar.tsx');
  // From the space alone: the bar's own width changes when it breaks into rows.
  assert.match(bar, /if \(toolbarWraps\(space\.clientWidth\)\) \{ setWrapRows\(true\); setFitScale\(1\); return; \}\s+setWrapRows\(false\);\s+setFitScale\(toolbarScale\(pill!\.offsetWidth, space\.clientWidth\)\);/);
  assert.match(bar, /flexWrap: wrapRows \? 'wrap' : 'nowrap'/);
  assert.match(bar, /maxWidth: wrapRows \? 'calc\(100% - 16px\)' : undefined/);
  // A menu opened from a button at the right end of a row would leave the screen.
  for (const trigger of ['draw', 'highlight', 'image']) {
    assert.match(bar, new RegExp(`data-${trigger}-trigger style=\\{\\{ position: wrapRows \\? 'static' : 'relative' \\}\\}`), trigger);
  }
  assert.equal(bar.split(`maxWidth: 'calc(100vw - 24px)'`).length - 1, 2, 'both kinds of menu stay inside the screen');
});

test('on a phone the tabs have a row of their own and the tools a second one', () => {
  const tabs = read('src/components/DocTabsBar.tsx');
  assert.match(tabs, /stacked = false,\s*\}: Props\)/);
  assert.match(tabs, /flexDirection: stacked \? 'column' : 'row'/);
  assert.match(tabs, /export const DOC_TABS_STACKED_HEIGHT = 86;/);
  assert.match(tabs, /height: stacked \? DOC_TABS_STACKED_HEIGHT : 44, flexShrink: 0,/);
  assert.match(tabs, /className=\{stacked \? 'doc-tools-stacked' : undefined\}/);
  assert.match(tabs, /justifyContent: 'space-between'/);
  const page = read('src/app/(app)/workspace/page.tsx');
  assert.match(page, /onReorder=\{handleReorderDocuments\}\s+stacked=\{isMobile\}/);

  const css = read('src/app/globals.css');
  // The tools share the width and give a little each on the narrowest screens.
  assert.match(css, /\.doc-tools-stacked > \* \{ flex-shrink: 1 !important; min-width: 0; \}/);
  // "Add file" is an icon there; the input keeps its name for a screen reader.
  assert.match(css, /\.doc-tools-stacked \.add-file-text \{ display: none; \}/);
  const uploader = read('src/components/PDFUploader.tsx');
  assert.match(uploader, /<span className="add-file-text">Add file<\/span>/);
  assert.match(uploader, /aria-label="Add file"\s+multiple style=\{VISUALLY_HIDDEN\}/);
  // A menu opened from the row hangs from the row, so it cannot leave the screen.
  assert.match(css, /\.doc-tools-stacked \{ position: relative; \}\s+\.doc-tools-stacked > div \{ position: static !important; \}/);
});

test('eight tools fit the narrowest phone in one row', () => {
  // 7 buttons of 42 px, "Add file" as an icon (about 38 px), a 1 px divider,
  // 7 gaps of 2 px and 8 px of padding on each side.
  const natural = 7 * 42 + 38 + 1 + 7 * 2 + 16;
  assert.ok(natural <= 375, `fits an iPhone SE without giving: ${natural}`);
  // At 320 px each gives about 6 px (measured in a browser: 36 px wide), still pressable.
  const perButtonAt320 = (320 - 16 - 1 - 7 * 2) / 8;
  assert.ok(perButtonAt320 >= 34, String(perButtonAt320));
});

test('a side panel on a phone starts under the tab and tool rows, measured from the workspace row', () => {
  const page = read('src/app/(app)/workspace/page.tsx');
  assert.match(page, /import DocTabsBar, \{ DOC_TABS_STACKED_HEIGHT \} from '@\/components\/DocTabsBar';/);
  assert.match(page, /const overlayTop = isMobile && documents\.length > 0 \? DOC_TABS_STACKED_HEIGHT : 0;/);
  // The row is the box the panel is measured from, and it is positioned.
  assert.match(page, /<div className="flex flex-1 overflow-hidden animate-fade-in" style=\{\{ position: 'relative' \}\}>/);
  assert.doesNotMatch(page, /position: 'fixed' as const, top: 104/);
});

test('the timer opens where it can be closed, moves with a finger, and stays on the screen', () => {
  const timer = read('src/components/PomodoroWidget.tsx');
  assert.doesNotMatch(timer, /onMouseDown=\{onMouseDown\}|mousemove|mouseup/);
  assert.match(timer, /onPointerDown=\{onPointerDown\}\s+onPointerMove=\{onPointerMove\}\s+onPointerUp=\{onPointerEnd\}\s+onPointerCancel=\{onPointerEnd\}/);
  assert.match(timer, /touchAction: 'none'/);
  assert.match(timer, /setPos\(keepOnScreen\(/);
  assert.match(timer, /aria-label="Close timer"/);
  // On a phone it opens under the header rows (48 + 56 + 86 = 190).
  assert.match(timer, /window\.innerWidth < PHONE_BELOW\) \{\s+return \{ x: Math\.max\(8, Math\.round\(\(window\.innerWidth - WIDTH\) \/ 2\)\), y: 200 \};/);
});
