// A browser that refuses to keep a Blob in IndexedDB (Safari in a private
// window: "Error preparing Blob/File data to be stored in object store").
// Before, adding a document there did nothing and said nothing: the write was
// rejected with `null` and nobody was told. Now the same bytes are kept as a
// plain buffer and read back as a file.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');

/** A small IndexedDB: one store per database; `refuses(value)` makes a write fail the way Safari does. */
function fakeIndexedDb(refuses = () => false) {
  const databases = new Map();
  const later = (fn) => setTimeout(fn, 0);
  return {
    databases,
    open(name) {
      const request = {};
      later(() => {
        const fresh = !databases.has(name);
        if (fresh) databases.set(name, new Map());
        const rows = databases.get(name);
        const db = {
          objectStoreNames: { contains: () => !fresh },
          createObjectStore() {},
          close() {},
          transaction() {
            const tx = { error: null };
            let failed = false;
            const done = () => later(() => (failed ? tx.onabort?.() : tx.oncomplete?.()));
            tx.objectStore = () => ({
              put(value, key) {
                // Safari: the request fails, the transaction aborts, and tx.error stays null.
                if (refuses(value)) { failed = true; later(() => { tx.onerror?.(); }); done(); return {}; }
                rows.set(key, value); done(); return {};
              },
              get(key) { const req = {}; later(() => { req.result = rows.get(key); req.onsuccess?.(); }); return req; },
              delete(key) { rows.delete(key); done(); return {}; },
              getAllKeys() { const req = {}; later(() => { req.result = [...rows.keys()]; req.onsuccess?.(); }); return req; },
            });
            return tx;
          },
        };
        request.result = db;
        if (fresh) request.onupgradeneeded?.();
        request.onsuccess?.();
      });
      return request;
    },
  };
}

function loadStore(indexedDb) {
  globalThis.indexedDB = indexedDb;
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'user-1' } } }, error: null }) },
    from: () => ({ select: () => ({ eq: () => ({ eq: async () => ({ data: [], error: null }), then: (r) => r({ data: [], error: null }) }) }) }),
  };
  return loadSource('src/lib/pdfStore.ts', { '@/lib/supabase/client': { createClient: () => client } });
}

const holdsBlob = (value) => value instanceof Blob || Object.values(value ?? {}).some((v) => v instanceof Blob);
const pdf = () => new Blob(['%PDF-1.4 the bytes of a document'], { type: 'application/pdf' });

test('an ordinary browser keeps the file as it is', async () => {
  const idb = fakeIndexedDb();
  const store = loadStore(idb);
  await store.savePdfBlob('doc-1', pdf(), { filename: 'notes.pdf', fingerprint: 'abc' });
  const kept = idb.databases.get('studysync_pdfs_user_user-1').get('doc-1');
  assert.ok(kept.blob instanceof Blob, 'stored as a Blob');
  const read = await store.getStoredPdf('doc-1');
  assert.equal(await read.blob.text(), '%PDF-1.4 the bytes of a document');
  assert.equal(read.filename, 'notes.pdf');
});

test('a browser that refuses Blobs keeps the same bytes, and the file reads back whole', async () => {
  const idb = fakeIndexedDb(holdsBlob);
  const store = loadStore(idb);
  await store.savePdfBlob('doc-1', pdf(), { filename: 'notes.pdf', fingerprint: 'abc' });
  const kept = idb.databases.get('studysync_pdfs_user_user-1').get('doc-1');
  assert.ok(kept.bytes instanceof ArrayBuffer, 'stored as plain bytes');
  assert.equal(holdsBlob(kept), false);

  const read = await store.getStoredPdf('doc-1');
  assert.ok(read.blob instanceof Blob);
  assert.equal(read.blob.type, 'application/pdf');
  assert.equal(await read.blob.text(), '%PDF-1.4 the bytes of a document');
  assert.equal(read.filename, 'notes.pdf');
  assert.equal(read.fingerprint, 'abc');
  assert.deepEqual(await store.getAllStoredDocIds(), ['doc-1']);
  assert.equal(await (await store.getPdfBlob('doc-1')).text(), '%PDF-1.4 the bytes of a document');
});

test('when nothing can be stored the caller gets a real error, never null', async () => {
  const store = loadStore(fakeIndexedDb(() => true));
  const error = await store.savePdfBlob('doc-1', pdf()).then(() => null, (e) => e);
  assert.ok(error instanceof Error, `rejected with ${error}`);
  assert.match(error.message, /could not keep the file/);
});
