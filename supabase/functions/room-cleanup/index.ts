// Scheduled every hour by pg_cron (public.schedule_room_cleanup, migration
// 20261227010000_ended_rooms_are_removed). Runs one bounded pass that removes
// study rooms which ended more than a day ago: their PDF in Storage first, then
// the room itself. It uses the service-role key that Supabase injects into Edge
// Functions. Each call must present the database-generated invocation token
// (the same one as the recording worker), which is checked server-side.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { runRoomCleanup } from './cleanup.ts';

const url = Deno.env.get('SUPABASE_URL');
const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  if (!url || !key) return new Response('Worker not configured', { status: 500 });
  const passDeadline = AbortSignal.timeout(50_000);
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input: RequestInfo | URL, init: RequestInit = {}) => fetch(input, {
        ...init,
        signal: AbortSignal.any([passDeadline, AbortSignal.timeout(10_000), ...(init.signal ? [init.signal] : [])]),
      }),
    },
  });
  const token = req.headers.get('x-worker-token') ?? '';
  const check = await client.rpc('recording_worker_token_ok', { p_token: token });
  if (check.error || check.data !== true) return new Response('Forbidden', { status: 403 });
  try {
    const result = await runRoomCleanup(client, { limit: 20, timeBudgetMs: 45_000 });
    return Response.json(result);
  } catch {
    // Nothing is lost: rooms that were not removed are picked again next hour.
    return Response.json({ error: 'Clean-up pass failed; the rooms stay due.' }, { status: 500 });
  }
});
