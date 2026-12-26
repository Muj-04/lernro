import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

type DueRoom = { id: string; host_user_id: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE = 100;
/**
 * One bounded pass that removes study rooms which ended more than a day ago.
 * The caller supplies a server-only service-role client. For each room the
 * files go first, then the database rows: remove_closed_room refuses while the
 * room's folder still holds a file, so a failure never leaves a file behind
 * that nothing points to. A room that could not be removed is tried again on a
 * later pass.
 */
export async function runRoomCleanup(client: SupabaseClient, options: {
  limit?: number; timeBudgetMs?: number; now?: () => number;
} = {}) {
  const limit = Math.max(1, Math.min(options.limit ?? 20, 50));
  const now = options.now ?? Date.now;
  const deadline = now() + Math.max(1, Math.min(options.timeBudgetMs ?? 45_000, 60_000));
  const due = await client.rpc('rooms_due_for_removal', { p_limit: limit });
  if (due.error) throw new Error('Rooms due for removal could not be read.');
  const rooms = (due.data as DueRoom[] | null) ?? [];
  let removed = 0, deferred = 0;
  for (const room of rooms) {
    if (now() >= deadline) { deferred++; continue; }
    try {
      // The folder is built from the room's own ids only, and only when both
      // are real ids: an empty value would name a folder shared by all rooms.
      if (!UUID.test(String(room.id)) || !UUID.test(String(room.host_user_id))) throw new Error('Unexpected room id.');
      const folder = `${room.host_user_id}/rooms/${room.id}`;
      for (let page = 0; page < 10; page++) {
        const listed = await client.storage.from('pdfs').list(folder, { limit: PAGE });
        if (listed.error) throw new Error('Room files could not be listed.');
        const paths = (listed.data ?? []).map((entry) => `${folder}/${entry.name}`);
        if (!paths.length) break;
        const gone = await client.storage.from('pdfs').remove(paths);
        if (gone.error) throw new Error('Room files could not be removed.');
        if (paths.length < PAGE) break;
      }
      const done = await client.rpc('remove_closed_room', { p_room_id: room.id });
      if (done.error) throw new Error('Room could not be removed.');
      if (done.data === true) removed++; else deferred++;
    } catch {
      deferred++;
    }
  }
  return { due: rooms.length, removed, deferred };
}
