import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { localAdmin, openForm, serverRows } from './helpers';
import { everythingIsStillThere, studyInTheWorkspace } from './study';

// The path a new student takes, end to end, in a real browser against a real
// (throwaway, local) Supabase with every migration applied:
// sign up, confirm the address, sign in, add a document, draw, write a note,
// bookmark, load the page again, delete the account.
test('a new student signs up, studies, comes back to the same work, and can delete the account', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const admin = localAdmin();
  const tag = `${testInfo.project.name.replace(/[^a-z0-9]/g, '')}${testInfo.retry}${randomBytes(3).toString('hex')}`;
  const email = `check-${tag}@example.com`;
  const password = `${randomBytes(12).toString('base64url')}aA1!`;
  let userId = '';
  let plainPage = 0;

  const signIn = async () => {
    await openForm(page, '/login');
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Log In', exact: true }).click();
  };

  await test.step('sign up', async () => {
    await openForm(page, '/register');
    await page.getByLabel('Display name').fill('Browser Check');
    await page.getByLabel('Username').fill(`check_${tag}`.slice(0, 24));
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Create Account' }).click();
    await expect(page.getByText('Account created! Check your email to confirm, then log in.')).toBeVisible({ timeout: 30_000 });

    const { data, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
    expect(error).toBeNull();
    const user = data.users.find((candidate) => candidate.email === email);
    expect(user, 'the account exists').toBeTruthy();
    userId = user!.id;
    expect(user!.email_confirmed_at ?? null, 'the address is not confirmed yet').toBeNull();
    // The sign-up made the profile, with the chosen username.
    const { data: profile } = await admin.from('profiles').select('handle, plan').eq('id', userId).single();
    expect(profile).toMatchObject({ handle: `check_${tag}`.slice(0, 24), plan: 'free' });
  });

  await test.step('an unconfirmed address cannot sign in', async () => {
    await signIn();
    await expect(page.getByText(/email not confirmed/i)).toBeVisible({ timeout: 30_000 });
    expect(new URL(page.url()).pathname).toBe('/login');
  });

  await test.step('confirm the address and sign in', async () => {
    // Stands in for the link in the confirmation email.
    const { error } = await admin.auth.admin.updateUserById(userId, { email_confirm: true });
    expect(error).toBeNull();
    await signIn();
    await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 45_000 });
  });

  await test.step('add a document, draw, write a note, bookmark the page', async () => {
    ({ plainPage } = await studyInTheWorkspace(page, admin, userId));
  });

  await test.step('load the page again: everything is still there', async () => {
    await everythingIsStillThere(page, plainPage);
  });

  await test.step('delete the account: nothing of it is left and it cannot sign in', async () => {
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Delete account', exact: true }).click();
    await page.getByRole('button', { name: 'Delete my account', exact: true }).click();
    await page.waitForURL((url) => url.pathname === '/', { timeout: 60_000 });

    const { data } = await admin.auth.admin.getUserById(userId);
    expect(data.user, 'the account is gone').toBeNull();
    for (const table of ['documents', 'drawings', 'text_notes', 'bookmarks']) {
      expect(await serverRows(admin, table, userId), `${table} of the account`).toEqual([]);
    }
    const { data: files } = await admin.storage.from('pdfs').list(userId);
    expect(files ?? [], 'uploaded files of the account').toEqual([]);

    await signIn();
    await expect(page.getByText('Incorrect email or password. Please try again.')).toBeVisible({ timeout: 30_000 });
  });
});
