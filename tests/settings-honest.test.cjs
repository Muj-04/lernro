// Settings say "saved" only when they were, and a privacy choice that could
// not be read is never offered for saving as "Everyone".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadSource } = require('./load-source.cjs');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');

/** preferences.ts over a stand-in table: `row` is what is stored, `fail` makes every request fail. */
function preferences({ row = null, fail = false, signedIn = true } = {}) {
  const writes = [];
  const result = (data) => (fail ? { data: null, error: { message: 'Failed to fetch' } } : { data, error: null });
  const client = {
    from(table) {
      assert.equal(table, 'user_settings');
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => result(row) }) }),
        upsert: async (update, options) => { writes.push({ update, options }); return result(null); },
      };
    },
  };
  const api = loadSource('src/lib/supabase/preferences.ts', {
    './dbShared': { sb: () => client, userId: async () => (signedIn ? 'user-1' : null) },
  });
  return { ...api, writes };
}

test('settings that could not be read are "unknown", not the defaults', async () => {
  const stored = preferences({ row: { language: 'ar', daily_study_goal_hours: 4, community_visibility: 'only_me' } });
  assert.deepEqual({ ...(await stored.readUserSettings()) }, { language: 'ar', dailyStudyGoalHours: 4, communityVisibility: 'only_me' });

  // Nothing saved yet: the defaults are the truth.
  assert.deepEqual({ ...(await preferences().readUserSettings()) }, { language: 'en', dailyStudyGoalHours: 2, communityVisibility: 'everyone' });

  // The request failed, or nobody is signed in: unknown.
  assert.equal(await preferences({ fail: true, row: { community_visibility: 'only_me' } }).readUserSettings(), null);
  assert.equal(await preferences({ signedIn: false }).readUserSettings(), null);

  // For display only, the defaults stand in.
  assert.equal((await preferences({ fail: true }).getUserSettings()).communityVisibility, 'everyone');
  assert.equal((await preferences({ fail: true }).getUserSettings()).language, 'en');
});

test('saving reports whether it was stored', async () => {
  const ok = preferences();
  assert.equal(await ok.saveUserSettings({ communityVisibility: 'friends' }), true);
  assert.equal(ok.writes.length, 1);
  assert.equal(ok.writes[0].update.community_visibility, 'friends');
  assert.equal(ok.writes[0].update.user_id, 'user-1');
  assert.equal('language' in ok.writes[0].update, false, 'only what was changed is written');

  assert.equal(await preferences({ fail: true }).saveUserSettings({ dailyStudyGoalHours: 3 }), false);
  const signedOut = preferences({ signedIn: false });
  assert.equal(await signedOut.saveUserSettings({ language: 'ar' }), false);
  assert.equal(signedOut.writes.length, 0);
});

test('the privacy screen cannot save over a choice it could not read', () => {
  const privacy = read('src/features/settings/PrivacySection.tsx');
  assert.match(privacy, /readUserSettings\(\)\.then\(\(s\) => \{[\s\S]*?if \(s\) setVisibility\(s\.communityVisibility\);\s+setLoadFailed\(!s\);/);
  assert.doesNotMatch(privacy, /getUserSettings/);
  assert.match(privacy, /<PrimaryBtn onClick=\{handleSave\} disabled=\{loading \|\| loadFailed\}>/);
  assert.match(privacy, /disabled=\{loading \|\| loadFailed\}\s+aria-pressed=\{!loadFailed && visibility === value\}/);
  assert.match(privacy, /\{loadFailed && \(\s+<p role="alert"[\s\S]*?t\('set_priv_load_failed'\)[\s\S]*?t\('set_try_again'\)/);
});

test('"Done" is shown only after a save that worked', () => {
  for (const [file, call] of [
    ['src/features/settings/PrivacySection.tsx', 'saveUserSettings({ communityVisibility: visibility })'],
    ['src/features/settings/StudySection.tsx', 'saveUserSettings({ dailyStudyGoalHours: goal })'],
  ]) {
    const source = read(file);
    const at = source.indexOf(`if (!await ${call}) { setSaveFailed(true); return; }`);
    assert.ok(at > 0, `${file}: a failed save stops here`);
    assert.ok(source.indexOf('setSaved(true)', at) > at, `${file}: "Done" comes after`);
    assert.match(source, /\{saveFailed && <p role="alert"[^>]*>\{t\('set_not_saved'\)\}<\/p>\}/);
  }
});

test('the new messages exist in English and Arabic', () => {
  const i18n = read('src/lib/i18n.ts');
  for (const key of ['set_priv_load_failed', 'set_try_again', 'set_not_saved']) {
    assert.equal((i18n.match(new RegExp(`^  ${key}: `, 'gm')) ?? []).length, 2, key);
  }
});
