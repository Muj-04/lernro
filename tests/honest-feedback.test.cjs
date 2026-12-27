// What the workspace tells a person must be true: Ctrl+S reports the real
// state of the save queue, a file that cannot be opened says so, and text is
// stored the way it was typed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadSource } = require('./load-source.cjs');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');

test('Ctrl+S says "saved" only when nothing is waiting', () => {
  const { describeSaveState } = loadSource('src/lib/saveCheck.ts');
  assert.deepEqual(describeSaveState([], true), { saved: true, message: 'Everything is saved ✓' });
  assert.deepEqual(describeSaveState([], false), { saved: true, message: 'Everything is saved ✓' });

  const one = describeSaveState([{ status: 'pending' }], true);
  assert.equal(one.saved, false);
  assert.match(one.message, /^Not saved yet\. 1 change is kept on this device/);

  const offline = describeSaveState([{ status: 'pending' }, { status: 'blocked' }], false);
  assert.equal(offline.saved, false);
  assert.match(offline.message, /^You are offline\. 2 changes are kept on this device and will be sent when you are back online\.$/);

  const unreachable = describeSaveState([{ status: 'pending', error: 'Failed to fetch' }], true);
  assert.equal(unreachable.saved, false);
  assert.match(unreachable.message, /server could not be reached/);
  assert.match(unreachable.message, /sent again automatically/);

  const conflict = describeSaveState([{ status: 'conflict' }, { status: 'pending' }], true);
  assert.equal(conflict.saved, false);
  assert.match(conflict.message, /^1 change could not be saved and needs your decision: see "Unsaved changes"/);
  assert.match(describeSaveState([{ status: 'conflict' }, { status: 'conflict' }], true).message, /^2 changes could not be saved and need your decision/);
});

test('the Ctrl+S handler retries the queue and reads it before it speaks', () => {
  const page = read('src/app/(app)/workspace/page.tsx');
  assert.doesNotMatch(page, /showToast\('Synced/);
  const handler = page.slice(page.indexOf('const handleSaveShortcut'), page.indexOf('// ── Hooks'));
  assert.ok(handler.length > 200, 'handler found');
  const retry = handler.lastIndexOf('retryPendingDocumentWrites(owner)');
  assert.equal(handler.split('retryPendingDocumentWrites(owner)').length - 1, 2, 'a second pass for what the first left');
  const readQueue = handler.indexOf('describeSaveState(listDocumentWrites(owner), online)');
  assert.ok(retry > 0 && readQueue > retry, 'retries first, then reads the queue');
  assert.match(handler, /showToast\(report\.message, report\.saved \? 'ok' : 'problem'\)/);
  assert.match(page, /if \(e\.key === 's' \|\| e\.key === 'S'\) \{\s+e\.preventDefault\(\);\s+void handleSaveShortcut\(\);/);
});

test('a message about something that failed does not wear the green check', () => {
  const page = read('src/app/(app)/workspace/page.tsx');
  assert.match(page, /toast\.tone === 'problem'\s+\? <AlertTriangle/);
  assert.match(page, /role=\{toast\.tone === 'problem' \? 'alert' : 'status'\}/);
  for (const text of ['Could not reopen this document.', 'Deletion failed; your local work is retained.', 'Document registration failed; source retained locally.']) {
    const uses = page.split(`'${text}'`).length - 1;
    const asProblem = page.split(`'${text}', 'problem')`).length - 1;
    assert.ok(uses > 0, text);
    assert.equal(asProblem, uses, `"${text}" is shown as a problem every time`);
  }
});

test('a file that cannot be opened says why, and the files after it still open', () => {
  const { couldNotOpenMessage } = loadSource('src/lib/saveCheck.ts');
  const protectedPdf = Object.assign(new Error('No password given'), { name: 'PasswordException' });
  assert.equal(couldNotOpenMessage('exam.pdf', protectedPdf), '"exam.pdf" is protected by a password and cannot be opened here.');
  const broken = Object.assign(new Error('Invalid PDF structure.'), { name: 'InvalidPDFException' });
  assert.equal(couldNotOpenMessage('notes.pdf', broken), '"notes.pdf" could not be opened. The file may be damaged.');
  assert.match(couldNotOpenMessage('big.pdf', new Error('This browser could not keep the file.')), /storage is full/);
  assert.match(couldNotOpenMessage('big.pdf', Object.assign(new Error('x'), { name: 'QuotaExceededError' })), /storage is full/);
  assert.equal(couldNotOpenMessage('a.pdf', null), '"a.pdf" could not be opened. The file may be damaged.');
  const long = couldNotOpenMessage(`${'x'.repeat(80)}.pdf`, broken);
  assert.ok(long.length < 110, 'a long name is shortened');

  const page = read('src/app/(app)/workspace/page.tsx');
  const loop = page.slice(page.indexOf('for (const f of files) {'), page.indexOf("if (anyRestored) showToast"));
  assert.match(loop, /try \{\s+added = await addDocument\(f\);\s+\} catch \(error\) \{[\s\S]*?showToast\(couldNotOpenMessage\(f\.name, error\), 'problem'\);\s+continue;/);

  // The address made for a file that then fails to open is released.
  const hook = read('src/hooks/usePDF.ts');
  assert.match(hook, /\} catch \(error\) \{[^}]*URL\.revokeObjectURL\(url\);\s+throw error;/);
});

test('the small "Add file" button reports a refused file', () => {
  const uploader = read('src/components/PDFUploader.tsx');
  assert.match(uploader, /onRejected\?\.\(message\)/);
  assert.match(uploader, /was not added\. \$\{reason\}/);
  const page = read('src/app/(app)/workspace/page.tsx');
  assert.match(page, /<PDFUploader onFilesAdded=\{handleFilesAdded\} compact onRejected=\{message => showToast\(message, 'problem'\)\} \/>/);
});

test('typed text is stored as it was typed', () => {
  const { sanitizeText } = loadSource('src/lib/sanitize.ts');
  assert.equal(sanitizeText('Q&A: if a<b and c>d'), 'Q&A: if a<b and c>d');
  assert.equal(sanitizeText('  x < 5 && y > 2  '), 'x < 5 && y > 2');
  assert.equal(sanitizeText('<b>bold</b> & "quoted"'), '<b>bold</b> & "quoted"');
  assert.equal(sanitizeText('line one\nline two\ttabbed'), 'line one\nline two\ttabbed');
  assert.equal(sanitizeText('مرحبا 👋 café'), 'مرحبا 👋 café');
  // Characters that cannot be shown, and the marks that reverse text, go.
  assert.equal(sanitizeText('a\u0000b\u0007c'), 'abc');
  assert.equal(sanitizeText('invoice\u202Efdp.exe'), 'invoicefdp.exe');
  assert.equal(sanitizeText('x\u2066y\u2069z'), 'xyz');
  assert.equal(sanitizeText(''), '');
  assert.equal(sanitizeText(undefined), '');
  assert.equal(sanitizeText('   '), '');
});

test('no page shows stored text as HTML, so nothing depends on stripping tags', () => {
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!/\.(tsx|ts)$/.test(entry.name)) continue;
      const source = fs.readFileSync(full, 'utf8');
      const rel = path.relative(path.join(__dirname, '..'), full).replace(/\\/g, '/');
      const uses = (source.match(/dangerouslySetInnerHTML/g) ?? []).length;
      if (uses > 0 && rel !== 'src/app/layout.tsx') offenders.push(rel);
      // innerHTML may only be emptied, never filled.
      for (const match of source.matchAll(/\.innerHTML\s*=\s*([^;]+);/g)) {
        if (match[1].trim() !== "''") offenders.push(`${rel}: innerHTML = ${match[1].trim()}`);
      }
      if (/\.insertAdjacentHTML\(|document\.write\(/.test(source)) offenders.push(`${rel}: writes HTML`);
    }
  };
  walk(path.join(__dirname, '..', 'src'));
  assert.deepEqual(offenders, []);
  // The three scripts in the layout are fixed strings written in the file.
  const layout = read('src/app/layout.tsx');
  assert.equal((layout.match(/dangerouslySetInnerHTML=\{\{ __html: `/g) ?? []).length, (layout.match(/dangerouslySetInnerHTML/g) ?? []).length);
});
