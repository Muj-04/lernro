// Friend requests: a declined request is gone (the sender can ask again),
// one row per pair of people, true reasons when a request is refused, and the
// screen only changes when the database did.
// The functions of src/lib/supabase/friends.ts run here against the real
// schema (every migration, in PGlite) through a small stand-in client.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { migratedDb, makeUser, asUser, rejects } = require('./helpers/migrated-db.cjs');
const { loadSource } = require('./load-source.cjs');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');

let db;
before(async () => { db = await migratedDb(); });
after(async () => { await db?.close(); });

const owner = (sql, params = []) => db.transaction(async (tx) => {
  await tx.query(`SELECT set_config('request.jwt.claims', '{}', true)`);
  return (await tx.query(sql, params)).rows;
});
const one = (user, sql, params = []) => asUser(db, user, async (tx) => (await tx.query(sql, params)).rows);
const rowsBetween = (a, b) => owner(
  `SELECT id, requester_id, receiver_id, status FROM public.friendships
    WHERE (requester_id = $1 AND receiver_id = $2) OR (requester_id = $2 AND receiver_id = $1)`, [a, b]);
const requestNotifications = async (user) => (await owner(
  `SELECT count(*)::int AS n FROM public.notifications WHERE user_id = $1 AND type = 'friend_request'`, [user]))[0].n;

/** The parts of the Supabase client that friends.ts uses on "friendships", as one signed-in user. */
function clientFor(user, { offline = false } = {}) {
  const run = async (sql, params) => {
    if (offline) return { data: null, error: { message: 'Failed to fetch', code: '' } };
    try { return { data: await one(user, sql, params), error: null }; }
    catch (error) { return { data: null, error: { message: error.message, code: error.code } }; }
  };
  return {
    from(table) {
      assert.equal(table, 'friendships');
      const state = { op: 'select', filters: [], or: null, row: null, patch: null, returning: false };
      const where = (offset) => {
        const parts = state.filters.map(([column], i) => `${column} = $${i + 1 + offset}`);
        const params = state.filters.map(([, value]) => value);
        if (state.or) {
          const pairs = [...state.or.matchAll(/and\(requester_id\.eq\.([0-9a-f-]+),receiver_id\.eq\.([0-9a-f-]+)\)/g)];
          assert.equal(pairs.length, 2, `unexpected filter ${state.or}`);
          parts.push('(' + pairs.map((pair, i) => {
            params.push(pair[1], pair[2]);
            return `(requester_id = $${params.length - 1 + offset} AND receiver_id = $${params.length + offset})`;
          }).join(' OR ') + ')');
        }
        return { sql: parts.length ? ` WHERE ${parts.join(' AND ')}` : '', params };
      };
      const execute = async () => {
        if (state.op === 'insert') {
          return run(`INSERT INTO public.friendships (requester_id, receiver_id) VALUES ($1, $2) RETURNING id`,
            [state.row.requester_id, state.row.receiver_id]);
        }
        if (state.op === 'delete') { const w = where(0); return run(`DELETE FROM public.friendships${w.sql}`, w.params); }
        if (state.op === 'update') {
          const w = where(1);
          return run(`UPDATE public.friendships SET status = $1${w.sql}${state.returning ? ' RETURNING id' : ''}`, [state.patch.status, ...w.params]);
        }
        const w = where(0);
        return run(`SELECT id, requester_id, status FROM public.friendships${w.sql}`, w.params);
      };
      const firstRow = async () => { const { data, error } = await execute(); return { data: error ? null : (data[0] ?? null), error }; };
      const builder = {
        insert(row) { state.op = 'insert'; state.row = row; return builder; },
        delete() { state.op = 'delete'; return builder; },
        update(patch) { state.op = 'update'; state.patch = patch; return builder; },
        select() { state.returning = true; return builder; },
        eq(column, value) { state.filters.push([column, value]); return builder; },
        or(filter) { state.or = filter; return builder; },
        limit() { return builder; },
        single: firstRow,
        maybeSingle: firstRow,
        then(resolve, reject) { return execute().then(resolve, reject); },
      };
      return builder;
    },
  };
}
const friendsFor = (user, options) => loadSource('src/lib/supabase/friends.ts', {
  './dbShared': { sb: () => clientFor(user, options), userId: async () => user },
});

test('a declined request is gone, and the sender can ask again', async () => {
  const [ana, ben] = [await makeUser(db), await makeUser(db)];
  const sent = await friendsFor(ana).sendFriendRequest(ben);
  assert.equal(sent.ok, true);
  assert.equal(sent.status, 'pending');
  assert.equal(await requestNotifications(ben), 1);

  assert.equal(await friendsFor(ben).respondFriendRequest(sent.friendshipId, 'rejected'), 'done');
  assert.deepEqual(await rowsBetween(ana, ben), []);
  // The notification with its Accept and Decline buttons goes with the request.
  assert.equal(await requestNotifications(ben), 0);

  const again = await friendsFor(ana).sendFriendRequest(ben);
  assert.equal(again.ok, true, 'the sender is not locked out');
  assert.equal(await friendsFor(ben).respondFriendRequest(again.friendshipId, 'accepted'), 'done');
  assert.equal((await rowsBetween(ana, ben))[0].status, 'accepted');
});

test('a browser still running the earlier app declines by status, with the same outcome', async () => {
  const [ana, ben] = [await makeUser(db), await makeUser(db)];
  const id = (await one(ana, `INSERT INTO public.friendships (requester_id, receiver_id) VALUES ($1, $2) RETURNING id`, [ana, ben]))[0].id;
  await one(ben, `UPDATE public.friendships SET status = 'rejected' WHERE id = $1`, [id]);
  assert.deepEqual(await rowsBetween(ana, ben), []);
  assert.equal(await requestNotifications(ben), 0);
  // Accepting does not delete anything.
  const second = (await one(ana, `INSERT INTO public.friendships (requester_id, receiver_id) VALUES ($1, $2) RETURNING id`, [ana, ben]))[0].id;
  await one(ben, `UPDATE public.friendships SET status = 'accepted' WHERE id = $1`, [second]);
  assert.equal((await rowsBetween(ana, ben)).length, 1);
});

test('only the person asked can decline; the sender can only withdraw their own', async () => {
  const [ana, ben, eve] = [await makeUser(db), await makeUser(db), await makeUser(db)];
  const sent = await friendsFor(ana).sendFriendRequest(ben);
  // A stranger's decline and withdraw change nothing.
  assert.equal(await friendsFor(eve).respondFriendRequest(sent.friendshipId, 'rejected'), 'done');
  assert.equal(await friendsFor(eve).cancelFriendRequest(sent.friendshipId), true);
  assert.equal((await rowsBetween(ana, ben)).length, 1);
  // The sender cannot answer their own request.
  assert.equal(await friendsFor(ana).respondFriendRequest(sent.friendshipId, 'accepted'), 'gone');
  assert.equal(await friendsFor(ana).respondFriendRequest(sent.friendshipId, 'rejected'), 'done');
  assert.equal((await rowsBetween(ana, ben))[0].status, 'pending');
  // Withdrawing removes it and the notification.
  assert.equal(await friendsFor(ana).cancelFriendRequest(sent.friendshipId), true);
  assert.deepEqual(await rowsBetween(ana, ben), []);
  assert.equal(await requestNotifications(ben), 0);
  // Answering a request that is no longer there says so.
  assert.equal(await friendsFor(ben).respondFriendRequest(sent.friendshipId, 'accepted'), 'gone');
});

test('one row per pair: asking somebody who already asked you makes you friends', async () => {
  const [ana, ben] = [await makeUser(db), await makeUser(db)];
  const first = await friendsFor(ana).sendFriendRequest(ben);
  // The database refuses a second row in the other direction.
  const mirror = await rejects(one(ben, `INSERT INTO public.friendships (requester_id, receiver_id) VALUES ($1, $2)`, [ben, ana]));
  assert.equal(mirror.code, '23505');
  assert.match(mirror.message, /friendships_one_per_pair/);

  const back = await friendsFor(ben).sendFriendRequest(ana);
  assert.deepEqual({ ...back }, { ok: true, friendshipId: first.friendshipId, status: 'accepted' });
  const rows = await rowsBetween(ana, ben);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'accepted');
});

test('a refused request gives its true reason', async () => {
  const { FRIEND_REQUEST_REFUSALS } = friendsFor('x');
  const [ana, ben, cat, dan] = [await makeUser(db), await makeUser(db), await makeUser(db), await makeUser(db)];

  // Already sent.
  const sent = await friendsFor(ana).sendFriendRequest(ben);
  const twice = await friendsFor(ana).sendFriendRequest(ben);
  assert.deepEqual({ ...twice }, { ok: false, reason: 'already-sent', friendshipId: sent.friendshipId });

  // Already friends, asked from either side.
  await friendsFor(ben).respondFriendRequest(sent.friendshipId, 'accepted');
  assert.equal((await friendsFor(ana).sendFriendRequest(ben)).reason, 'already-friends');
  assert.equal((await friendsFor(ben).sendFriendRequest(ana)).reason, 'already-friends');

  // A block between the two, in either direction; the message does not say who blocked whom.
  await one(cat, `INSERT INTO public.user_blocks (blocker_id, blocked_id) VALUES ($1, $2)`, [cat, ana]);
  assert.equal((await friendsFor(ana).sendFriendRequest(cat)).reason, 'blocked');
  assert.equal((await friendsFor(cat).sendFriendRequest(ana)).reason, 'blocked');
  assert.doesNotMatch(FRIEND_REQUEST_REFUSALS.blocked, /block/i);

  // The daily limit for one person: three requests, then "tomorrow".
  for (let i = 0; i < 3; i++) {
    const request = await friendsFor(ana).sendFriendRequest(dan);
    assert.equal(request.ok, true, `request ${i + 1}`);
    assert.equal(await friendsFor(dan).respondFriendRequest(request.friendshipId, 'rejected'), 'done');
  }
  assert.equal((await friendsFor(ana).sendFriendRequest(dan)).reason, 'too-many');
  assert.match(FRIEND_REQUEST_REFUSALS['too-many'], /tomorrow/);

  // No connection.
  const offline = friendsFor(ana, { offline: true });
  assert.equal((await offline.sendFriendRequest(dan)).reason, 'failed');
  assert.equal(await offline.respondFriendRequest(sent.friendshipId, 'accepted'), 'failed');
  assert.equal(await offline.respondFriendRequest(sent.friendshipId, 'rejected'), 'failed');
  assert.equal(await offline.cancelFriendRequest(sent.friendshipId), false);
  assert.equal(await offline.removeFriend(sent.friendshipId), false);
  for (const reason of ['blocked', 'too-many', 'already-friends', 'already-sent', 'failed']) assert.ok(FRIEND_REQUEST_REFUSALS[reason].length > 10, reason);
});

test('ending a friendship or blocking removes the old request notification too', async () => {
  const [ana, ben] = [await makeUser(db), await makeUser(db)];
  const sent = await friendsFor(ana).sendFriendRequest(ben);
  await friendsFor(ben).respondFriendRequest(sent.friendshipId, 'accepted');
  assert.equal(await requestNotifications(ben), 1, 'kept while the friendship exists');
  assert.equal(await friendsFor(ana).removeFriend(sent.friendshipId), true);
  assert.equal(await requestNotifications(ben), 0);

  const [cat, dan] = [await makeUser(db), await makeUser(db)];
  await friendsFor(cat).sendFriendRequest(dan);
  await one(dan, `INSERT INTO public.user_blocks (blocker_id, blocked_id) VALUES ($1, $2)`, [dan, cat]);
  assert.deepEqual(await rowsBetween(cat, dan), []);
  assert.equal(await requestNotifications(dan), 0);
});

test('the migration cleans what was there: declined rows, doubled pairs, orphan notifications', async () => {
  const sql = read('supabase/migrations/20261227020000_friend_requests_one_per_pair.sql');
  const [a, b, c, d, e, f] = await Promise.all(Array.from({ length: 6 }, () => makeUser(db)));
  const quiet = (statement, params = []) => db.transaction(async (tx) => {
    await tx.query(`SELECT set_config('request.jwt.claims', '{}', true)`);
    await tx.query(`SET LOCAL session_replication_role = replica`);
    return (await tx.query(statement, params)).rows;
  });
  // The state before this migration: no pair rule, declined rows kept.
  await owner(`DROP INDEX public.friendships_one_per_pair`);
  await quiet(`INSERT INTO public.friendships (requester_id, receiver_id, status, created_at) VALUES
    ($1, $2, 'rejected', now() - interval '3 days'),
    ($3, $4, 'pending',  now() - interval '2 days'), ($4, $3, 'accepted', now() - interval '1 day'),
    ($5, $6, 'pending',  now() - interval '2 days'), ($6, $5, 'pending',  now() - interval '1 day')`, [a, b, c, d, e, f]);
  await quiet(`INSERT INTO public.notifications (user_id, type, data) VALUES
    ($1, 'friend_request', jsonb_build_object('friendship_id', gen_random_uuid())),
    ($1, 'room_invite', '{}'::jsonb)`, [b]);

  await db.exec(sql);

  assert.deepEqual(await rowsBetween(a, b), [], 'declined row removed');
  const cd = await rowsBetween(c, d);
  assert.equal(cd.length, 1); assert.equal(cd[0].status, 'accepted', 'the accepted row of a doubled pair is kept');
  const ef = await rowsBetween(e, f);
  assert.equal(ef.length, 1); assert.equal(ef[0].requester_id, e, 'the older request of a doubled pair is kept');
  assert.equal(await requestNotifications(b), 0, 'a notification for a request that is gone is removed');
  assert.equal((await owner(`SELECT count(*)::int AS n FROM public.notifications WHERE user_id = $1 AND type = 'room_invite'`, [b]))[0].n, 1, 'other notifications stay');
  // Running it again changes nothing and does not fail.
  await db.exec(sql);
  assert.equal((await rowsBetween(c, d)).length, 1);
});

test('the indexes that every page needed exist', async () => {
  const indexes = (await owner(`SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`)).map((r) => r.indexname);
  for (const name of ['friendships_one_per_pair', 'friendships_receiver_idx', 'notifications_user_newest_idx',
    'study_sessions_user_started_idx', 'text_notes_user_idx', 'voice_notes_user_idx', 'bookmarks_user_idx']) {
    assert.ok(indexes.includes(name), name);
  }
  // The helper functions are not callable by app users.
  for (const fn of ['drop_declined_friend_request', 'clear_friend_request_notification']) {
    const error = await rejects(one(await makeUser(db), `SELECT public.${fn}()`));
    assert.match(error.code, /^(42501|0A000|39P01)$/, `${fn}: ${error.code} ${error.message}`);
  }
});

test('the friends page changes the screen only after the database did', () => {
  const page = read('src/app/(app)/friends/page.tsx');
  const handlers = page.slice(page.indexOf('const handleAccept'), page.indexOf('// Blocking ends the friendship'));
  for (const call of ["respondFriendRequest(friendshipId, 'accepted')", "respondFriendRequest(friendshipId, 'rejected')", 'cancelFriendRequest(friendshipId)', 'removeFriend(friendshipId)']) {
    const at = handlers.indexOf(call);
    assert.ok(at > 0, call);
    const after = handlers.slice(at, at + 700);
    const failure = after.indexOf('setActionError(');
    const change = after.search(/set(Incoming|Friends|MyFriendships|Outgoing)\(\(prev\)/);
    assert.ok(failure > 0, `${call}: a failure is reported`);
    assert.ok(/return;/.test(after.slice(failure, failure + 400)), `${call}: and nothing else happens`);
    assert.ok(change > 0, `${call}: the lists change on success`);
  }
  assert.match(page, /\{actionError && \(\s+<p role="alert"/);
  assert.match(page, /setError\(FRIEND_REQUEST_REFUSALS\[outcome\.reason\]\)/);
  assert.doesNotMatch(page, /They may have blocked requests/);

  // The bell leaves a request unanswered when the answer did not go through.
  const bell = read('src/components/NotificationBell.tsx');
  assert.equal((bell.match(/if \(await respondFriendRequest\(friendshipId, '(accepted|rejected)'\) !== 'failed'\) await markRead\(notifId\);/g) ?? []).length, 2);
});
