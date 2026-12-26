// Saving a page (replace_study_collection_v2), against the real schema:
//   - a save replaces exactly the rows of its own scope (this user, this
//     document, this page) in every collection, and nothing else;
//   - a receipt keeps a fingerprint of the save instead of a copy of it;
//   - a repeated save is recognised, a reused write id is refused;
//   - receipts older than 30 days are removed, and a save repeated after that
//     is answered with a conflict, never applied twice;
//   - receipts written before the change still recognise their save.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');
const { pgcrypto } = require('@electric-sql/pglite/contrib/pgcrypto');
const { uuid_ossp } = require('@electric-sql/pglite/contrib/uuid_ossp');
const { migratedDb, makeUser, rejects } = require('./helpers/migrated-db.cjs');

const ROOT = path.join(__dirname, '..');
const MIGRATION = '20261227000000_faster_saves_small_receipts.sql';

let db;
before(async () => { db = await migratedDb(); });
after(async () => { await db?.close(); });

// Signed in as the user; the statement runs with the function's own rights.
const signedIn = (database, user, sql, params = []) => database.transaction(async (tx) => {
  await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, role: 'authenticated' })]);
  return (await tx.query(sql, params)).rows;
});
// The database owner (migrations, scheduled jobs): nobody signed in.
const owner = (database, sql, params = []) => database.transaction(async (tx) => {
  await tx.query(`SELECT set_config('request.jwt.claims', '{}', true)`);
  return (await tx.query(sql, params)).rows;
});
const newDocument = async (database, user, id = `doc-${randomUUID().slice(0, 8)}`) => {
  const [{ generation }] = await signedIn(database, user,
    `INSERT INTO public.documents (id, user_id, name, page_count) VALUES ($1, $2, 'Lecture.pdf', 9) RETURNING generation`, [id, user]);
  return { id, generation };
};
const save = async (database, user, collection, doc, page, revision, rows, writeId = randomUUID()) => Number((await signedIn(database, user,
  'SELECT public.replace_study_collection_v2($1,$2,$3,$4,$5,$6,$7::jsonb) AS revision',
  [collection, doc.id, doc.generation, page, revision, writeId, JSON.stringify(rows)]))[0].revision);

// One valid row per collection. `tag` ends up in a text column so rows can be told apart.
const COLLECTIONS = {
  text_notes: { doc: 'document_id', page: 'page_key', pages: ['1', '2'], mark: 'content',
    row: (tag) => ({ id: `tn-${randomUUID()}`, x: 1, y: 2, width: 30, height: 10, content: tag, font_size: 13, color: '#111111', category: null }) },
  drawings: { doc: 'document_id', page: 'page_key', pages: ['1', '2'], mark: 'canvas_data', single: true,
    row: (tag) => ({ canvas_data: tag }) },
  flashcards: { doc: 'doc_id', page: 'page_num', pages: ['1', '2'], mark: 'question',
    row: (tag) => ({ id: randomUUID(), question: tag, answer: 'a' }) },
  page_image_annotations: { doc: 'document_id', page: 'page_number', pages: ['1', '2'], mark: 'images', single: true,
    row: (tag) => ({ images: [tag] }) },
  bookmarks: { doc: 'document_id', page: null, pages: [''], mark: 'label',
    row: (tag) => ({ id: `bm-${randomUUID()}`, virtual_index: 3, label: tag, created_at: new Date().toISOString() }) },
  key_terms: { doc: 'document_id', page: null, pages: [''], mark: 'term',
    row: (tag) => ({ id: `kt-${randomUUID()}`, term: tag, definition: 'd', created_at: new Date().toISOString() }) },
  blank_pages: { doc: 'document_id', page: null, pages: [''], mark: 'bg_theme',
    row: (tag) => ({ id: `bp-${randomUUID()}`, insert_after_page: 1, canvas_data: null, images: [], bg_theme: tag, created_at: 1 }) },
};
const marks = async (collection, user, doc, page) => {
  const c = COLLECTIONS[collection];
  const rows = await owner(db, `SELECT ${c.mark}::text AS mark FROM public.${collection}
    WHERE user_id = $1 AND ${c.doc} = $2 ${c.page ? `AND ${c.page}::text = $3` : ''} ORDER BY 1`, c.page ? [user, doc.id, page] : [user, doc.id]);
  return rows.map((r) => r.mark.replace(/^\["|"\]$/g, ''));
};

test('a save replaces the rows of its own page and leaves every other page, document and user alone', async () => {
  const [a, b] = [await makeUser(db, { plan: 'premium' }), await makeUser(db, { plan: 'premium' })];
  const [docA, otherDocA, docB] = [await newDocument(db, a), await newDocument(db, a), await newDocument(db, b)];
  for (const [collection, c] of Object.entries(COLLECTIONS)) {
    const many = (tag) => (c.single ? [c.row(tag)] : [c.row(`${tag}-1`), c.row(`${tag}-2`)]);
    const expected = (tag) => (c.single ? [tag] : [`${tag}-1`, `${tag}-2`]);
    const [first, second] = [c.pages[0], c.pages[c.pages.length - 1]];
    // Fill: both pages of A's document, A's other document, and B's document.
    // Revision numbers only ever go up; a save needs the last one it was given.
    let revision = await save(db, a, collection, docA, first, 0, many('a-first'));
    assert.ok(revision > 0, collection);
    if (second !== first) await save(db, a, collection, docA, second, 0, many('a-second'));
    await save(db, a, collection, otherDocA, first, 0, many('a-other-doc'));
    await save(db, b, collection, docB, first, 0, many('b'));

    // Replace A's first page.
    const next = await save(db, a, collection, docA, first, revision, many('a-new'));
    assert.ok(next > revision, collection);
    revision = next;
    assert.deepEqual(await marks(collection, a, docA, first), expected('a-new'), `${collection}: the page holds the new rows only`);
    if (second !== first) assert.deepEqual(await marks(collection, a, docA, second), expected('a-second'), `${collection}: the other page is untouched`);
    assert.deepEqual(await marks(collection, a, otherDocA, first), expected('a-other-doc'), `${collection}: the other document is untouched`);
    assert.deepEqual(await marks(collection, b, docB, first), expected('b'), `${collection}: the other user is untouched`);

    // Clearing a page removes its rows and nothing else.
    assert.ok(await save(db, a, collection, docA, first, revision, []) > revision, collection);
    assert.deepEqual(await marks(collection, a, docA, first), [], `${collection}: the page is empty`);
    assert.deepEqual(await marks(collection, b, docB, first), expected('b'), `${collection}: the other user is still untouched`);
  }
});

test('the reading position (one row per user) is saved and replaced', async () => {
  const [a, b] = [await makeUser(db), await makeUser(db)];
  const [docA, secondDocA, docB] = [await newDocument(db, a), await newDocument(db, a), await newDocument(db, b)];
  const first = await save(db, a, 'session_state', docA, '', 0, [{ virtual_index: 4 }]);
  await save(db, b, 'session_state', docB, '', 0, [{ virtual_index: 7 }]);
  await save(db, a, 'session_state', docA, '', first, [{ virtual_index: 5 }]);
  await save(db, a, 'session_state', secondDocA, '', 0, [{ virtual_index: 2 }]);
  const rows = await owner(db, 'SELECT user_id, doc_id, virtual_index FROM public.session_state WHERE user_id = ANY($1) ORDER BY virtual_index', [[a, b]]);
  assert.deepEqual(rows, [{ user_id: a, doc_id: secondDocA.id, virtual_index: 2 }, { user_id: b, doc_id: docB.id, virtual_index: 7 }]);
});

test('the delete names its rows by column, so an index can find them', async () => {
  const [{ body }] = await owner(db, `SELECT pg_get_functiondef('public.replace_study_collection_v2(text,text,uuid,text,bigint,uuid,jsonb)'::regprocedure) AS body`);
  assert.doesNotMatch(body, /to_jsonb\(r\)/, 'no row-to-JSON comparison');
  assert.match(body, /DELETE FROM public\.%I WHERE user_id=\$1 AND %I=\$2 AND document_generation=\$3/);
  // Every collection has an index that starts with those columns.
  for (const [collection, c] of Object.entries({ ...COLLECTIONS, session_state: { doc: 'doc_id' } })) {
    const indexes = await owner(db, `SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = $1`, [collection]);
    assert.ok(indexes.some(({ indexdef }) => indexdef.includes(`(${c.doc}, user_id, document_generation)`)), `${collection} has the index`);
  }
});

test('a receipt keeps a fingerprint, not a copy of what was saved', async () => {
  const user = await makeUser(db);
  const doc = await newDocument(db, user);
  const secret = `handwriting-${randomUUID()}`;
  const writeId = randomUUID();
  await save(db, user, 'drawings', doc, '1', 0, [{ canvas_data: secret }], writeId);

  const columns = (await owner(db, `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'document_collection_receipts'`)).map((r) => r.column_name);
  assert.ok(!columns.includes('payload'), 'the payload column is gone');
  const [receipt] = await owner(db, 'SELECT * FROM public.document_collection_receipts WHERE user_id = $1 AND write_id = $2', [user, writeId]);
  assert.match(receipt.payload_hash, /^[0-9a-f]{64}$/);
  assert.ok(Date.now() - new Date(receipt.created_at).getTime() < 60_000, 'the receipt is dated');
  assert.ok(!JSON.stringify(receipt).includes(secret), 'the receipt does not hold the saved content');
});

test('a repeated save is answered from its receipt; a reused write id is refused', async () => {
  const user = await makeUser(db);
  const doc = await newDocument(db, user);
  const writeId = randomUUID();
  const rows = [COLLECTIONS.text_notes.row('first')];
  const answer = await save(db, user, 'text_notes', doc, '1', 0, rows, writeId);
  // A later save moves the page on.
  assert.ok(await save(db, user, 'text_notes', doc, '1', answer, [COLLECTIONS.text_notes.row('second')]) > answer);
  // The first answer was lost and the device sends the first save again: same answer, nothing changes.
  assert.equal(await save(db, user, 'text_notes', doc, '1', 0, rows, writeId), answer);
  assert.deepEqual(await marks('text_notes', user, doc, '1'), ['second']);
  // The same rows with the keys in another order are the same save.
  const reordered = [Object.fromEntries(Object.entries(rows[0]).reverse())];
  assert.equal(await save(db, user, 'text_notes', doc, '1', 0, reordered, writeId), answer);

  // The same write id with other content, another page or another revision is not.
  for (const [label, args] of [
    ['other rows', ['text_notes', doc, '1', 0, [COLLECTIONS.text_notes.row('other')]]],
    ['other page', ['text_notes', doc, '2', 0, rows]],
    ['other revision', ['text_notes', doc, '1', answer, rows]],
  ]) {
    const error = await rejects(save(db, user, ...args, writeId));
    assert.equal(error.code, 'PDC02', label);
  }
  assert.deepEqual(await marks('text_notes', user, doc, '1'), ['second']);
});

test('receipts older than 30 days are removed by the nightly job; a save repeated after that is a conflict, not a second write', async () => {
  const user = await makeUser(db);
  const doc = await newDocument(db, user);
  const [oldWrite, recentWrite] = [randomUUID(), randomUUID()];
  const rows = [COLLECTIONS.text_notes.row('old')];
  const answer = await save(db, user, 'text_notes', doc, '1', 0, rows, oldWrite);
  await save(db, user, 'text_notes', doc, '1', answer, [COLLECTIONS.text_notes.row('recent')], recentWrite);
  await owner(db, `UPDATE public.document_collection_receipts SET created_at = now() - interval '31 days' WHERE write_id = $1`, [oldWrite]);
  await owner(db, `UPDATE public.document_collection_receipts SET created_at = now() - interval '29 days' WHERE write_id = $1`, [recentWrite]);

  const [{ removed }] = await owner(db, 'SELECT public.purge_old_save_receipts() AS removed');
  assert.ok(removed >= 1);
  const left = (await owner(db, 'SELECT write_id FROM public.document_collection_receipts WHERE user_id = $1', [user])).map((r) => r.write_id);
  assert.deepEqual(left, [recentWrite]);

  const error = await rejects(save(db, user, 'text_notes', doc, '1', 0, rows, oldWrite));
  assert.equal(error.code, 'PDC01', 'the device is told the page moved on');
  assert.deepEqual(await marks('text_notes', user, doc, '1'), ['recent'], 'the old save is not applied again');

  const [job] = await owner(db, `SELECT schedule, command FROM cron.job WHERE jobname = 'studysync-purge-save-receipts'`);
  assert.equal(job.schedule, '23 3 * * *');
  assert.match(job.command, /purge_old_save_receipts\(\)/);
  // People cannot run it.
  const denied = await rejects(db.transaction(async (tx) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, role: 'authenticated' })]);
    await tx.query('SET LOCAL ROLE authenticated');
    return tx.query('SELECT public.purge_old_save_receipts()');
  }));
  assert.match(denied.message, /permission denied/);
});

test('receipts written before the change still recognise their save', async () => {
  // A database as it was before this migration, with a save made by the old function.
  const old = new PGlite({ extensions: { pgcrypto, uuid_ossp } });
  try {
    await old.exec(fs.readFileSync(path.join(ROOT, 'tests/fixtures/supabase-platform-shim.sql'), 'utf8'));
    const dir = path.join(ROOT, 'supabase/migrations');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    assert.ok(files.includes(MIGRATION));
    for (const file of files.filter((f) => f < MIGRATION)) await old.exec(fs.readFileSync(path.join(dir, file), 'utf8'));

    const user = await makeUser(old);
    const doc = await newDocument(old, user);
    const writeId = randomUUID();
    const rows = [{ canvas_data: 'data:image/png;base64,AAAA', extra: { nested: [1, 2, { k: 'v' }], text: 'ünïcode ✓' } }];
    const answer = await save(old, user, 'drawings', doc, '1', 0, rows, writeId);
    const [before] = await owner(old, 'SELECT payload FROM public.document_collection_receipts WHERE write_id = $1', [writeId]);
    assert.ok(before.payload, 'the old receipt held a full copy');

    for (const file of files.filter((f) => f >= MIGRATION)) await old.exec(fs.readFileSync(path.join(dir, file), 'utf8'));

    const [receipt] = await owner(old, 'SELECT * FROM public.document_collection_receipts WHERE write_id = $1', [writeId]);
    assert.equal(receipt.payload, undefined);
    assert.match(receipt.payload_hash, /^[0-9a-f]{64}$/);
    // The device repeats the save it made before the change.
    assert.equal(await save(old, user, 'drawings', doc, '1', 0, rows, writeId), answer);
    const error = await rejects(save(old, user, 'drawings', doc, '1', 0, [{ canvas_data: 'something else' }], writeId));
    assert.equal(error.code, 'PDC02');
    // And saving goes on as usual.
    assert.ok(await save(old, user, 'drawings', doc, '1', answer, [{ canvas_data: 'next' }]) > answer);
  } finally { await old.close(); }
});
