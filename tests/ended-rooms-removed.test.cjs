// A study room that has ended is removed one day later, with its file.
// The database part runs against the real schema (all migrations); the
// clean-up pass (src/lib/server/roomCleanup.ts, the logic of the Edge Function
// "room-cleanup") runs against that database with a stand-in for Storage.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');
const { pgcrypto } = require('@electric-sql/pglite/contrib/pgcrypto');
const { uuid_ossp } = require('@electric-sql/pglite/contrib/uuid_ossp');
const { migratedDb, makeUser, asUser, rejects } = require('./helpers/migrated-db.cjs');
const { supabaseOver } = require('./helpers/pg-supabase.cjs');
const { loadSource } = require('./load-source.cjs');

const ROOT = path.join(__dirname, '..');
const MIGRATION = '20261227010000_ended_rooms_are_removed.sql';
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
const { runRoomCleanup } = loadSource('src/lib/server/roomCleanup.ts');

let db;
before(async () => { db = await migratedDb(); });
after(async () => { await db?.close(); });

// The database owner (migrations, scheduled jobs): nobody signed in.
const owner = (sql, params = [], database = db) => database.transaction(async (tx) => {
  await tx.query(`SELECT set_config('request.jwt.claims', '{}', true)`);
  return (await tx.query(sql, params)).rows;
});
// Test set-up only: write a column that the triggers otherwise keep fixed.
const pretend = (sql, params = []) => db.transaction(async (tx) => {
  await tx.query(`SELECT set_config('request.jwt.claims', '{}', true)`);
  await tx.query(`SET LOCAL session_replication_role = replica`);
  return (await tx.query(sql, params)).rows;
});
const count = async (sql, params = []) => (await owner(`SELECT count(*)::int AS n FROM ${sql}`, params))[0].n;
const folderOf = (host, id) => `${host}/rooms/${id}`;
const addFile = (name) => pretend(`INSERT INTO storage.objects (bucket_id, name, metadata) VALUES ('pdfs', $1, '{"size": 10}')`, [name]);
const fileExists = async (name) => (await count(`storage.objects WHERE bucket_id = 'pdfs' AND name = $1`, [name])) === 1;

/** An open room with its PDF in storage. */
async function newRoom(host, { file = true } = {}) {
  const id = randomUUID();
  await asUser(db, host, (tx) => tx.query(
    `INSERT INTO public.study_rooms (id, host_user_id, document_name, pdf_path, status, max_members, expires_at)
     VALUES ($1, $2, 'Lecture.pdf', $3, 'active', 5, now() + interval '6 hours')`, [id, host, `${folderOf(host, id)}/document.pdf`]));
  if (file) await addFile(`${folderOf(host, id)}/document.pdf`);
  return id;
}
const end = (host, id) => asUser(db, host, (tx) => tx.query(`UPDATE public.study_rooms SET status = 'closed' WHERE id = $1`, [id]));
const endedFor = (id, interval) => pretend(`UPDATE public.study_rooms SET closed_at = now() - $2::interval WHERE id = $1`, [id, interval]);
const room = async (id) => (await owner('SELECT status, closed_at, removal_tried_at FROM public.study_rooms WHERE id = $1', [id]))[0];
const seconds = (date) => Math.abs(Date.now() - new Date(date).getTime()) / 1000;

/** Storage, as the service role sees it, over the test database's storage.objects. */
function storageOver({ failFor = () => false } = {}) {
  const calls = [];
  return {
    calls,
    from(bucket) {
      return {
        async list(folder, { limit }) {
          calls.push(['list', folder]);
          const rows = await owner(`SELECT name FROM storage.objects WHERE bucket_id = $1 AND starts_with(name, $2) ORDER BY name LIMIT $3`, [bucket, `${folder}/`, limit]);
          return { data: rows.map((r) => ({ name: r.name.slice(folder.length + 1) })), error: null };
        },
        async remove(paths) {
          calls.push(['remove', paths]);
          if (failFor(paths)) return { data: null, error: { message: 'storage offline' } };
          await pretend(`DELETE FROM storage.objects WHERE bucket_id = $1 AND name = ANY($2)`, [bucket, paths]);
          return { data: [], error: null };
        },
      };
    },
  };
}
const client = (storage = storageOver()) => ({ ...supabaseOver(db), storage });
const service = supabaseOver;

// ── when a room ended ──────────────────────────────────────────────────────
test('ending a room records the moment, and the host cannot move it', async () => {
  const host = await makeUser(db, { plan: 'premium' });
  const id = await newRoom(host);
  assert.equal((await room(id)).closed_at, null, 'an open room has no end');

  await end(host, id);
  const ended = (await room(id)).closed_at;
  assert.ok(ended && seconds(ended) < 60, 'the end is now');

  // The host writes an old date, hoping to get the room removed (or a future one, to keep it).
  await asUser(db, host, (tx) => tx.query(`UPDATE public.study_rooms SET closed_at = now() - interval '9 days', document_name = 'x' WHERE id = $1`, [id]));
  await asUser(db, host, (tx) => tx.query(`UPDATE public.study_rooms SET closed_at = NULL WHERE id = $1`, [id]));
  assert.deepEqual((await room(id)).closed_at, ended);

  // A room cannot be created already ended in the past either.
  const other = randomUUID();
  await asUser(db, host, (tx) => tx.query(
    `INSERT INTO public.study_rooms (id, host_user_id, document_name, pdf_path, status, max_members, closed_at)
     VALUES ($1, $2, 'Doc', 'x', 'active', 5, now() - interval '9 days')`, [other, host]));
  assert.equal((await room(other)).closed_at, null);
});

test('the 10-minute job that ends rooms records the moment too', async () => {
  const host = await makeUser(db, { plan: 'premium' });
  const id = await newRoom(host);
  await owner(`UPDATE public.study_rooms SET expires_at = now() - interval '1 minute' WHERE id = $1`, [id]);
  await owner('SELECT public.close_expired_rooms()');
  const state = await room(id);
  assert.equal(state.status, 'closed');
  assert.ok(seconds(state.closed_at) < 60);
});

test('rooms that ended before this change get the best known date', async () => {
  const old = new PGlite({ extensions: { pgcrypto, uuid_ossp } });
  try {
    await old.exec(read('tests/fixtures/supabase-platform-shim.sql'));
    const files = fs.readdirSync(path.join(ROOT, 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
    assert.ok(files.includes(MIGRATION));
    for (const file of files.filter((f) => f < MIGRATION)) await old.exec(read(`supabase/migrations/${file}`));
    const host = await makeUser(old, { plan: 'premium' });
    const [longAgo, justNow, open] = [randomUUID(), randomUUID(), randomUUID()];
    await old.transaction(async (tx) => {
      await tx.query(`SELECT set_config('request.jwt.claims', '{}', true)`);
      await tx.query(`SET LOCAL session_replication_role = replica`);
      await tx.query(`INSERT INTO public.study_rooms (id, host_user_id, document_name, pdf_path, status, max_members, created_at, expires_at) VALUES
        ($1, $4, 'a', 'a', 'closed', 5, now() - interval '30 days', now() - interval '30 days' + interval '6 hours'),
        ($2, $4, 'b', 'b', 'closed', 5, now() - interval '1 hour', now() + interval '5 hours'),
        ($3, $4, 'c', 'c', 'active', 5, now() - interval '1 hour', now() + interval '5 hours')`, [longAgo, justNow, open, host]);
    });
    for (const file of files.filter((f) => f >= MIGRATION)) await old.exec(read(`supabase/migrations/${file}`));
    const at = async (id) => (await owner('SELECT closed_at, expires_at FROM public.study_rooms WHERE id = $1', [id], old))[0];
    assert.deepEqual((await at(longAgo)).closed_at, (await at(longAgo)).expires_at, 'its time limit');
    assert.ok(seconds((await at(justNow)).closed_at) < 60, 'never in the future');
    assert.equal((await at(open)).closed_at, null);
  } finally { await old.close(); }
});

// ── who may run it ─────────────────────────────────────────────────────────
test('only the server can ask which rooms are due or remove one', async () => {
  const host = await makeUser(db, { plan: 'premium' });
  const id = await newRoom(host, { file: false });
  await end(host, id);
  await endedFor(id, '3 days');
  for (const call of [`SELECT * FROM public.rooms_due_for_removal(5)`, `SELECT public.remove_closed_room('${id}')`, `SELECT public.schedule_room_cleanup('https://abcdefghijklmnopqrst.supabase.co')`]) {
    const error = await rejects(asUser(db, host, (tx) => tx.query(call)));
    assert.match(error.message, /permission denied/, call);
  }
  // Even with the right to call them, somebody who is not the service role is refused.
  for (const call of [`SELECT * FROM public.rooms_due_for_removal(5)`, `SELECT public.remove_closed_room('${id}')`]) {
    const error = await rejects(owner(call));
    assert.equal(error.code, '42501', call);
  }
  assert.equal((await room(id)).status, 'closed', 'the room is still there');
  assert.equal((await service(db).rpc('remove_closed_room', { p_room_id: id })).data, true);
});

// ── removing a room ────────────────────────────────────────────────────────
test('a room that ended more than a day ago is removed with everything in it; a newer one and an open one stay', async () => {
  const [host, guest] = [await makeUser(db, { plan: 'premium' }), await makeUser(db, { plan: 'premium' })];
  const [old, recent, open] = [await newRoom(host), await newRoom(host), await newRoom(host)];
  const notes = {};
  for (const id of [old, recent, open]) {
    await owner(`INSERT INTO public.room_members (room_id, user_id) VALUES ($1, $2), ($1, $3)`, [id, host, guest]);
    await owner(`INSERT INTO public.room_strokes (room_id, page_key, user_id, stroke) VALUES ($1, 'pdf:1', $2, $3::jsonb)`,
      [id, guest, JSON.stringify({ id: 'local', tool: 'pen', penType: 'normal', color: '#111111', size: 2, points: [{ x: 1, y: 2 }], canvasW: 800, canvasH: 1000 })]);
    await owner(`INSERT INTO public.room_blank_pages (id, room_id, created_at, created_by) VALUES ($1, $2, 1, $3)`, [`rbp-${randomUUID()}`, id, guest]);
    await owner(`INSERT INTO public.room_drawings (room_id, page_number, data) VALUES ($1, 1, '[]')`, [id]);
    await owner(`INSERT INTO public.room_document_events (id, room_id, user_id, file_name) VALUES ((SELECT coalesce(max(id), 0) + 1 FROM public.room_document_events), $1, $2, 'Next.pdf')`, [id, host]);
    await owner(`INSERT INTO public.room_invitations (room_id, inviter_id, invitee_id, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')`, [id, host, guest]);
    // Three recordings: one published, one whose upload never finished, one that never got a file.
    const op = async (state, objectPath) => (await owner(`
      INSERT INTO recording_private.operations (note_id, owner_id, scope, scope_id, object_path, state, mime, byte_size, page_number, duration, recorded_at)
      VALUES ($1, $2, 'room', $3, $4, $5, 'audio/webm', 10, '1', 1, now()) RETURNING id`, [randomUUID(), guest, id, objectPath, state]))[0].id;
    notes[id] = { published: await op('published', `rooms/${id}/${randomUUID()}.webm`), waiting: await op('awaiting_upload', `rooms/${id}/${randomUUID()}.webm`), noFile: await op('awaiting_upload', null) };
    await pretend(`INSERT INTO public.room_voice_notes (id, room_id, user_id, recording_operation_id) VALUES ($1, $2, $3, $4)`, [randomUUID(), id, guest, notes[id].published]);
  }
  await end(host, old); await endedFor(old, '25 hours');
  await end(host, recent); await endedFor(recent, '23 hours');

  const api = service(db);
  const due = (await api.rpc('rooms_due_for_removal', { p_limit: 50 })).data.filter((r) => [old, recent, open].includes(r.id));
  assert.deepEqual(due, [{ id: old, host_user_id: host }], 'only the room that ended more than a day ago is due');
  assert.ok(seconds((await room(old)).removal_tried_at) < 60, 'and it is noted as picked');

  // Its file is still in storage: the room is not touched.
  assert.equal((await api.rpc('remove_closed_room', { p_room_id: old })).data, false);
  assert.equal(await count('public.room_strokes WHERE room_id = $1', [old]), 1);

  await pretend(`DELETE FROM storage.objects WHERE name = $1`, [`${folderOf(host, old)}/document.pdf`]);
  assert.equal((await api.rpc('remove_closed_room', { p_room_id: old })).data, true);
  for (const table of ['study_rooms WHERE id', 'room_members WHERE room_id', 'room_strokes WHERE room_id', 'room_blank_pages WHERE room_id', 'room_drawings WHERE room_id',
    'room_document_events WHERE room_id', 'room_invitations WHERE room_id', 'room_voice_notes WHERE room_id']) {
    assert.equal(await count(`public.${table} = $1`, [old]), 0, table);
  }
  // The audio is handed to the recording worker, which removes the files.
  const states = Object.fromEntries((await owner(`SELECT id, state FROM recording_private.operations WHERE scope_id = $1`, [old])).map((r) => [r.id, r.state]));
  assert.deepEqual(states, { [notes[old].published]: 'deleting', [notes[old].waiting]: 'deleting', [notes[old].noFile]: 'blocked' });

  // Asked again, or for a room that is not due: nothing happens.
  assert.equal((await api.rpc('remove_closed_room', { p_room_id: old })).data, false);
  for (const id of [recent, open]) {
    await pretend(`DELETE FROM storage.objects WHERE name = $1`, [`${folderOf(host, id)}/document.pdf`]);
    assert.equal((await api.rpc('remove_closed_room', { p_room_id: id })).data, false);
    assert.equal(await count('public.room_strokes WHERE room_id = $1', [id]), 1);
    assert.equal(await count('public.room_members WHERE room_id = $1', [id]), 2);
    const kept = (await owner(`SELECT state FROM recording_private.operations WHERE scope_id = $1 ORDER BY state`, [id])).map((r) => r.state);
    assert.deepEqual(kept, ['awaiting_upload', 'awaiting_upload', 'published']);
  }
  // The people are untouched.
  assert.equal(await count('auth.users WHERE id = ANY($1)', [[host, guest]]), 2);
});

// ── the clean-up pass ──────────────────────────────────────────────────────
test('the pass removes the files first, then the room', async () => {
  const host = await makeUser(db, { plan: 'premium' });
  const id = await newRoom(host);
  await addFile(`${folderOf(host, id)}/Old name (1).pdf`);
  await end(host, id); await endedFor(id, '2 days');
  const storage = storageOver();
  const result = await runRoomCleanup(client(storage), { limit: 50 });
  assert.ok(result.removed >= 1);
  assert.equal(result.deferred, 0);
  assert.equal(await count('public.study_rooms WHERE id = $1', [id]), 0);
  assert.equal(await count(`storage.objects WHERE starts_with(name, $1)`, [`${folderOf(host, id)}/`]), 0);
  const mine = storage.calls.filter(([, arg]) => JSON.stringify(arg).includes(id));
  assert.deepEqual(mine, [['list', folderOf(host, id)], ['remove', [`${folderOf(host, id)}/Old name (1).pdf`, `${folderOf(host, id)}/document.pdf`]]]);
});

test('when storage fails the room and its file stay, and the next pass removes them', async () => {
  const host = await makeUser(db, { plan: 'premium' });
  const [ok, stuck] = [await newRoom(host), await newRoom(host)];
  for (const id of [ok, stuck]) { await end(host, id); await endedFor(id, '2 days'); }
  const failing = storageOver({ failFor: (paths) => paths.some((p) => p.includes(stuck)) });
  const first = await runRoomCleanup(client(failing), { limit: 50 });
  assert.deepEqual(first, { due: 2, removed: 1, deferred: 1 });
  assert.equal(await count('public.study_rooms WHERE id = $1', [ok]), 0);
  assert.equal((await room(stuck)).status, 'closed');
  assert.ok(await fileExists(`${folderOf(host, stuck)}/document.pdf`));

  assert.deepEqual(await runRoomCleanup(client(), { limit: 50 }), { due: 1, removed: 1, deferred: 0 });
  assert.equal(await count('public.study_rooms WHERE id = $1', [stuck]), 0);
  assert.equal(await fileExists(`${folderOf(host, stuck)}/document.pdf`), false);
  assert.deepEqual(await runRoomCleanup(client(), { limit: 50 }), { due: 0, removed: 0, deferred: 0 });
});

test('a room that cannot be removed does not hold up the others', async () => {
  const host = await makeUser(db, { plan: 'premium' });
  const [stuck, second, third] = [await newRoom(host), await newRoom(host), await newRoom(host)];
  await end(host, stuck); await endedFor(stuck, '9 days');
  await end(host, second); await endedFor(second, '3 days');
  await end(host, third); await endedFor(third, '2 days');
  const failing = () => storageOver({ failFor: (paths) => paths.some((p) => p.includes(stuck)) });
  // One room per pass. The oldest is tried first, fails, and goes to the back of the line.
  assert.deepEqual(await runRoomCleanup(client(failing()), { limit: 1 }), { due: 1, removed: 0, deferred: 1 });
  assert.deepEqual(await runRoomCleanup(client(failing()), { limit: 1 }), { due: 1, removed: 1, deferred: 0 });
  assert.equal(await count('public.study_rooms WHERE id = $1', [second]), 0);
  assert.deepEqual(await runRoomCleanup(client(failing()), { limit: 1 }), { due: 1, removed: 1, deferred: 0 });
  assert.equal(await count('public.study_rooms WHERE id = $1', [third]), 0);
  assert.equal((await room(stuck)).status, 'closed');
  await runRoomCleanup(client(), { limit: 50 });
  assert.equal(await count('public.study_rooms WHERE id = $1', [stuck]), 0);
});

test('a host cannot aim the clean-up at somebody else\'s file', async () => {
  const [host, victim] = [await makeUser(db, { plan: 'premium' }), await makeUser(db, { plan: 'premium' })];
  const victimRoom = await newRoom(victim);
  const victimFile = `${folderOf(victim, victimRoom)}/document.pdf`;
  const id = randomUUID();
  // The room's pdf_path names the other person's file.
  await asUser(db, host, (tx) => tx.query(
    `INSERT INTO public.study_rooms (id, host_user_id, document_name, pdf_path, status, max_members) VALUES ($1, $2, 'Doc', $3, 'active', 5)`, [id, host, victimFile]));
  await end(host, id); await endedFor(id, '2 days');
  const storage = storageOver();
  await runRoomCleanup(client(storage), { limit: 50 });
  assert.equal(await count('public.study_rooms WHERE id = $1', [id]), 0, 'the room itself is removed');
  assert.ok(await fileExists(victimFile), 'the other person\'s file is still there');
  assert.equal(await count('public.study_rooms WHERE id = $1', [victimRoom]), 1);
  assert.ok(storage.calls.every(([, arg]) => !JSON.stringify(arg).includes(victim)), 'storage was never asked about the other person\'s folder');
});

// ── the pass on its own (no database) ──────────────────────────────────────
function fakeClient({ due = [], files = {}, removeRoom = () => true } = {}) {
  const calls = [];
  return {
    calls,
    rpc: async (name, args) => {
      calls.push([name, args]);
      if (name === 'rooms_due_for_removal') return { data: due, error: null };
      return { data: removeRoom(args.p_room_id), error: null };
    },
    storage: { from: (bucket) => ({
      list: async (folder, options) => { calls.push(['list', bucket, folder, options]); return { data: (files[folder] ?? []).slice(0, options.limit).map((name) => ({ name })), error: null }; },
      remove: async (paths) => { calls.push(['remove', bucket, paths]); for (const p of paths) { const i = p.lastIndexOf('/'); files[p.slice(0, i)] = (files[p.slice(0, i)] ?? []).filter((n) => n !== p.slice(i + 1)); } return { data: [], error: null }; },
    }) },
  };
}
const HOST = '11111111-1111-4111-8111-111111111111';
const ROOM = '22222222-2222-4222-8222-222222222222';

test('a value that is not an id never reaches storage', async () => {
  for (const bad of [{ id: '', host_user_id: HOST }, { id: ROOM, host_user_id: '' }, { id: '..', host_user_id: HOST }, { id: ROOM, host_user_id: `${HOST}/rooms/x` }, { id: null, host_user_id: null }]) {
    const fake = fakeClient({ due: [bad] });
    assert.deepEqual(await runRoomCleanup(fake), { due: 1, removed: 0, deferred: 1 });
    assert.deepEqual(fake.calls.map((c) => c[0]), ['rooms_due_for_removal'], JSON.stringify(bad));
  }
});

test('only the pdfs bucket and the room\'s own folder are touched, also with more than one page of files', async () => {
  const folder = `${HOST}/rooms/${ROOM}`;
  const names = Array.from({ length: 230 }, (_, i) => `file-${String(i).padStart(3, '0')}.pdf`);
  const fake = fakeClient({ due: [{ id: ROOM, host_user_id: HOST }], files: { [folder]: [...names] } });
  assert.deepEqual(await runRoomCleanup(fake), { due: 1, removed: 1, deferred: 0 });
  const storageCalls = fake.calls.filter((c) => c[0] === 'list' || c[0] === 'remove');
  assert.ok(storageCalls.every((c) => c[1] === 'pdfs'));
  assert.ok(storageCalls.filter((c) => c[0] === 'list').every((c) => c[2] === folder));
  const removed = storageCalls.filter((c) => c[0] === 'remove').flatMap((c) => c[2]);
  assert.deepEqual(removed.sort(), names.map((n) => `${folder}/${n}`));
  assert.deepEqual(fake.calls.at(-1), ['remove_closed_room', { p_room_id: ROOM }]);
});

test('the pass is bounded, and a room the database refuses counts as not done', async () => {
  const many = Array.from({ length: 80 }, () => ({ id: randomUUID(), host_user_id: HOST }));
  const fake = fakeClient({ due: many.slice(0, 50), removeRoom: () => false });
  const result = await runRoomCleanup(fake, { limit: 500 });
  assert.deepEqual(fake.calls[0], ['rooms_due_for_removal', { p_limit: 50 }]);
  assert.deepEqual(result, { due: 50, removed: 0, deferred: 50 });
  // Out of time: the rest is left for the next pass without touching storage.
  let clock = 0;
  const late = fakeClient({ due: many.slice(0, 3) });
  assert.deepEqual(await runRoomCleanup(late, { timeBudgetMs: 10, now: () => (clock += 6) }), { due: 3, removed: 1, deferred: 2 });
  await assert.rejects(runRoomCleanup({ rpc: async () => ({ data: null, error: { message: 'down' } }) }), /could not be read/);
});

// ── the Edge Function and its schedule ─────────────────────────────────────
test('the Edge Function runs exactly the tested logic, behind the worker token', () => {
  const body = (file) => read(file).split('\n').slice(1).join('\n');
  assert.equal(body('supabase/functions/room-cleanup/cleanup.ts'), body('src/lib/server/roomCleanup.ts'),
    'Copy src/lib/server/roomCleanup.ts to supabase/functions/room-cleanup/cleanup.ts (keep the npm: import) and redeploy the function.');
  const index = read('supabase/functions/room-cleanup/index.ts');
  assert.match(index, /recording_worker_token_ok/);
  assert.ok(index.indexOf('recording_worker_token_ok') < index.indexOf('runRoomCleanup(client'), 'the token is checked before any work');
  assert.match(index, /if \(check\.error \|\| check\.data !== true\) return new Response\('Forbidden', \{ status: 403 \}\)/);
});

test('the schedule calls the function once an hour with the worker token, and only for a real project address', async () => {
  const error = await rejects(owner(`SELECT public.schedule_room_cleanup('https://evil.example.com')`));
  assert.match(error.message, /Expected https:\/\/<project-ref>\.supabase\.co/);
  await owner(`SELECT public.schedule_room_cleanup('https://abcdefghijklmnopqrst.supabase.co')`);
  const [job] = await owner(`SELECT schedule, command FROM cron.job WHERE jobname = 'studysync-room-cleanup'`);
  assert.equal(job.schedule, '41 * * * *');
  assert.match(job.command, /https:\/\/abcdefghijklmnopqrst\.supabase\.co\/functions\/v1\/room-cleanup/);
  assert.match(job.command, /x-worker-token/);
  assert.doesNotMatch(job.command, /[0-9a-f]{64}/, 'the token itself is not written into the job');
});
