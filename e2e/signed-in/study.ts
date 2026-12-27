import { expect, type Page } from '@playwright/test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { inkPixels, makePdf, serverRows, sheetBox, wordsOnScreen } from './helpers';

export const NOTE = 'note from the browser check';
/** A stroke across a third of the page adds far more coloured pixels than this. */
const STROKE_PIXELS = 300;

/**
 * What a student does in the workspace: adds a document, draws on it, writes a
 * note, bookmarks the page. Each step waits until the server holds the result.
 */
export async function studyInTheWorkspace(page: Page, admin: SupabaseClient, userId: string): Promise<{ plainPage: number }> {
  // The first-visit tour covers the page; close it whenever it shows.
  await page.addLocatorHandler(page.getByRole('button', { name: 'Skip tour' }), async (skip) => { await skip.click(); });

  await page.goto('/workspace');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'browser-check.pdf', mimeType: 'application/pdf', buffer: makePdf(['First page', 'Second page']),
  });
  await expect.poll(() => sheetBox(page).then(() => true, () => false), { timeout: 90_000, message: 'the document opens' }).toBe(true);
  await expect.poll(async () => (await serverRows(admin, 'documents', userId)).length, { timeout: 60_000, message: 'the document reaches the server' }).toBe(1);
  // Coloured pixels of the page as it is (smoothed edges of the text count a few hundred).
  const plainPage = await inkPixels(page);

  // A pen stroke across the page.
  await page.getByRole('button', { name: 'Draw', exact: true }).click();
  const sheet = await sheetBox(page);
  const at = (fx: number, fy: number) => [sheet.x + sheet.width * fx, sheet.y + sheet.height * fy] as const;
  await page.mouse.move(...at(0.25, 0.45));
  await page.mouse.down();
  for (const [fx, fy] of [[0.32, 0.5], [0.42, 0.54], [0.52, 0.5], [0.62, 0.56]] as const) {
    await page.mouse.move(...at(fx, fy), { steps: 5 });
  }
  await page.mouse.up();
  await expect.poll(() => inkPixels(page), { message: 'the stroke shows' }).toBeGreaterThan(plainPage + STROKE_PIXELS);
  await expect.poll(async () => (await serverRows(admin, 'drawings', userId)).length, { timeout: 45_000, message: 'the stroke reaches the server' }).toBe(1);

  // A typed note.
  await page.getByRole('button', { name: 'Text note', exact: true }).click();
  await page.mouse.click(...at(0.3, 0.72));
  if (!(await page.evaluate(() => document.activeElement?.tagName === 'TEXTAREA'))) {
    await page.mouse.click(...at(0.34, 0.76));
  }
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName), { message: 'the note takes the typing' }).toBe('TEXTAREA');
  await page.keyboard.type(NOTE);
  await page.getByRole('button', { name: 'Select / cursor (Esc)' }).click();
  await page.mouse.click(...at(0.8, 0.9));
  await expect.poll(async () => (await serverRows(admin, 'text_notes', userId)).map((row) => row.content), { timeout: 45_000, message: 'the note reaches the server' }).toEqual([NOTE]);

  // A bookmark on this page.
  await page.getByRole('button', { name: 'Bookmark page', exact: true }).click();
  await expect.poll(async () => (await serverRows(admin, 'bookmarks', userId)).length, { timeout: 45_000, message: 'the bookmark reaches the server' }).toBe(1);
  return { plainPage };
}

/** After loading the page again, everything is where it was left. */
export async function everythingIsStillThere(page: Page, plainPage: number): Promise<void> {
  await page.reload();
  await expect.poll(() => sheetBox(page).then(() => true, () => false), { timeout: 90_000, message: 'the document opens again' }).toBe(true);
  await expect.poll(() => inkPixels(page), { timeout: 45_000, message: 'the stroke is back' }).toBeGreaterThan(plainPage + STROKE_PIXELS);
  await expect.poll(() => wordsOnScreen(page, NOTE), { timeout: 45_000, message: 'the note is back' }).toBe(true);
  await expect(page.getByRole('button', { name: 'Remove bookmark', exact: true }), 'the page is still bookmarked').toBeVisible({ timeout: 45_000 });
}
