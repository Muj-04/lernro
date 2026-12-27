import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Page } from '@playwright/test';

/**
 * A service-role client for the Supabase these checks run against. They create
 * and delete accounts, so they refuse anything but a Supabase on this machine.
 */
export function localAdmin(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(url)) {
    throw new Error('The signed-in checks run only against a local Supabase: NEXT_PUBLIC_SUPABASE_URL must be http://127.0.0.1:<port>.');
  }
  if (!serviceKey) throw new Error('SUPABASE_SERVICE_ROLE_KEY of the local Supabase is not set.');
  return createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

/**
 * Open a page with a form and wait until React has taken it over. Text typed
 * into a field before that is thrown away when the page becomes interactive
 * (seen with the development server, which is slow on a first visit).
 */
export async function openForm(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.waitForFunction(() => {
    const field = document.querySelector('input');
    return !!field && Object.keys(field).some((key) => key.startsWith('__reactProps'));
  }, undefined, { timeout: 60_000 });
}

/** A small valid PDF with one line of text on each page. */
export function makePdf(pages: string[]): Buffer {
  const fontNumber = 3 + pages.length * 2;
  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`,
  ];
  pages.forEach((text, i) => {
    const content = `BT /F1 36 Tf 72 700 Td (${text.replace(/[()\\]/g, '')}) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${4 + i * 2} 0 R /Resources << /Font << /F1 ${fontNumber} 0 R >> >> >>`);
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((object, i) => {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

/**
 * Where the page of the document can be worked on: the part of the largest
 * canvas that is on the screen, without the strip at the bottom where the
 * floating tool bar sits (a click there would press a tool).
 */
export async function sheetBox(page: Page): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await page.evaluate(() => {
    let best: DOMRect | null = null;
    for (const canvas of document.querySelectorAll('canvas')) {
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 200 || rect.height < 200) continue;
      if (!best || rect.width * rect.height > best.width * best.height) best = rect;
    }
    if (!best) return null;
    const top = Math.max(best.top, 0);
    const bottom = Math.min(best.bottom, window.innerHeight - 150);
    return bottom - top < 200 ? null : { x: best.x, y: top, width: best.width, height: bottom - top };
  });
  if (!box) throw new Error('No page of a document is on the screen.');
  return box;
}

/**
 * How many coloured pixels the canvases hold. The test document is black text
 * on white, so colour means ink from the pen.
 */
export function inkPixels(page: Page): Promise<number> {
  return page.evaluate(() => {
    let ink = 0;
    for (const canvas of document.querySelectorAll('canvas')) {
      if (canvas.width < 200 || canvas.height < 200) continue;
      const context = canvas.getContext('2d');
      if (!context) continue;
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 100) continue;
        const max = Math.max(data[i], data[i + 1], data[i + 2]);
        const min = Math.min(data[i], data[i + 1], data[i + 2]);
        if (max - min > 80) ink += 1;
      }
    }
    return ink;
  });
}

/** The words are on the screen, as text or inside a note that is being edited. */
export function wordsOnScreen(page: Page, words: string): Promise<boolean> {
  return page.evaluate((wanted) => {
    if (document.body.innerText.includes(wanted)) return true;
    return [...document.querySelectorAll('textarea')].some((area) => area.value.includes(wanted));
  }, words);
}

/** Rows of one kind that the server holds for this account. */
export async function serverRows(admin: SupabaseClient, table: string, userId: string): Promise<Record<string, unknown>[]> {
  const { data, error } = await admin.from(table).select('*').eq('user_id', userId);
  if (error) throw new Error(`${table}: ${error.message}`);
  return data ?? [];
}
