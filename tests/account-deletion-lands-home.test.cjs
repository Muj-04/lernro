// After deleting the account the home page loads. Before, the guard that sends
// a signed-out visitor to the sign-in page raced that load, and in Safari it
// won: the person landed on "Log in" right after deleting the account.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');

test('the sign-out after an account deletion does not send the visitor to the sign-in page', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  let onAuthChange = null;
  const replaced = [];
  const effects = [];
  const guard = loadSource('src/hooks/useAuthGuard.ts', {
    react: { useEffect: (fn) => effects.push(fn) },
    'next/navigation': { useRouter: () => ({ replace: (to) => replaced.push(to) }) },
    '@/lib/supabase/client': { createClient: () => ({ auth: {
      getSession: async () => ({ data: { session: { user: { id: 'u' } } } }),
      onAuthStateChange: (fn) => { onAuthChange = fn; return { data: { subscription: { unsubscribe() {} } } }; },
    } }) },
    '@/lib/supabase/signedInUser': { loginPathForCurrentPage: () => '/login?redirect=%2Fsettings' },
  });
  guard.useAuthGuard();
  effects.forEach((fn) => fn());
  await new Promise((resolve) => setTimeout(resolve, 0));

  // An ordinary sign-out (another tab, an expired session) still goes to the sign-in page.
  onAuthChange('SIGNED_OUT');
  assert.deepEqual(replaced, ['/login?redirect=%2Fsettings']);

  // The one caused by deleting the account does not.
  guard.expectSignOutWithoutRedirect();
  onAuthChange('SIGNED_OUT');
  assert.deepEqual(replaced, ['/login?redirect=%2Fsettings'], 'no second redirect');

  const account = fs.readFileSync(path.join(__dirname, '..', 'src/features/settings/AccountSection.tsx'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(account, /expectSignOutWithoutRedirect\(\);\s+try \{\s+await Promise\.race\(\[\s+\(async \(\) => \{ await sb\.auth\.signOut\(\{ scope: 'local' \}\);/);
  assert.match(account, /finally \{\s+window\.location\.replace\('\/'\);/);
});
