import { apiErrorResponse, readBody } from '@/lib/api/request';
import { PolarSignatureError, verifyPolarWebhook } from '@/lib/billing/polar';
import { applyPolarEvent, type PolarEvent } from '@/lib/billing/polarWebhook';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

// The raw body is needed for the signature check.
export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  try { return await handlePost(req); } catch (error) { return apiErrorResponse(error); }
}

async function handlePost(req: NextRequest) {
  if (!req.headers.get('webhook-signature')) {
    return NextResponse.json({ error: 'Missing webhook-signature header' }, { status: 400 });
  }
  const body = await readBody(req, 1024 * 1024);
  let eventId: string;
  try {
    eventId = verifyPolarWebhook(body, req.headers, process.env.POLAR_WEBHOOK_SECRET ?? '');
  } catch (err) {
    if (!(err instanceof PolarSignatureError)) throw err;
    console.error('[polar/webhook] signature verification failed:', err.message);
    return NextResponse.json({ error: 'Invalid signature' }, { status: 403 });
  }
  let event: PolarEvent;
  try { event = JSON.parse(body) as PolarEvent; }
  catch { return NextResponse.json({ error: 'Invalid payload' }, { status: 400 }); }
  if (!event || typeof event !== 'object') return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });

  // Service-role client bypasses RLS for webhook writes
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  try {
    // The id is per delivery target and repeats on a retry, so it is the key
    // that makes a repeated delivery a no-op.
    await applyPolarEvent(admin, event, `polar:${eventId}`);
  } catch (err) {
    console.error('[polar/webhook] handler error:', err);
    // Not 2xx: Polar delivers again later.
    return NextResponse.json({ error: 'Handler error' }, { status: 500 });
  }
  return NextResponse.json({ received: true });
}
