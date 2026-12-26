-- A study room that has ended is removed one day later.
--
-- Nothing ever deleted an ended room: its strokes, blank pages, members,
-- invitations and events stayed in the database, and its PDF stayed in Storage
-- and kept counting against the host's storage allowance, with no screen to
-- free it. An ended room cannot be opened again by anybody, so none of it can
-- be seen any more.
--
-- Files in Storage can only be removed through the Storage API, so the work is
-- split: the Edge Function "room-cleanup" (service role) asks which rooms are
-- due, removes each room's folder from the "pdfs" bucket, then calls
-- remove_closed_room, which checks that the folder is empty and deletes the
-- room. The room's other tables go with it (ON DELETE CASCADE), and its voice
-- recordings are handed to the existing recording worker.

-- ── when a room ended ───────────────────────────────────────────────────────
ALTER TABLE public.study_rooms
  ADD COLUMN IF NOT EXISTS closed_at timestamp with time zone,
  ADD COLUMN IF NOT EXISTS removal_tried_at timestamp with time zone;

COMMENT ON COLUMN public.study_rooms.closed_at IS
  'When the room ended. NULL while it is open. Set by the trigger room_stamp_closed, not by clients.';
COMMENT ON COLUMN public.study_rooms.removal_tried_at IS
  'When the clean-up last picked this ended room. Rooms never tried come first, so one stuck room cannot hold up the others.';

-- Rooms that ended before this change: the best known moment is their time
-- limit (or 6 hours after they started), never later than now.
UPDATE public.study_rooms
   SET closed_at = least(now(), coalesce(expires_at, created_at + interval '6 hours', now()))
 WHERE status = 'closed' AND closed_at IS NULL;

-- Fires after room_plan_limits (triggers run in name order), which may still
-- change NEW.status.
CREATE OR REPLACE FUNCTION public.stamp_room_closed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.status = 'closed' THEN
    IF TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'closed' OR OLD.closed_at IS NULL THEN
      NEW.closed_at := now();
    ELSE
      NEW.closed_at := OLD.closed_at;
    END IF;
  ELSE
    NEW.closed_at := NULL;
    NEW.removal_tried_at := NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.stamp_room_closed() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS room_stamp_closed ON public.study_rooms;
CREATE TRIGGER room_stamp_closed BEFORE INSERT OR UPDATE ON public.study_rooms
  FOR EACH ROW EXECUTE FUNCTION public.stamp_room_closed();

-- ── which rooms are due ─────────────────────────────────────────────────────
-- Returns ended rooms older than a day and notes that they were picked.
CREATE OR REPLACE FUNCTION public.rooms_due_for_removal(p_limit integer DEFAULT 20)
 RETURNS TABLE(id uuid, host_user_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role required' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  WITH due AS (
    SELECT r.id FROM public.study_rooms r
     WHERE r.status = 'closed' AND r.closed_at < now() - interval '24 hours'
     ORDER BY r.removal_tried_at NULLS FIRST, r.closed_at, r.id
     LIMIT greatest(1, least(coalesce(p_limit, 20), 50))
     FOR UPDATE SKIP LOCKED
  )
  UPDATE public.study_rooms r SET removal_tried_at = now()
    FROM due WHERE r.id = due.id
  RETURNING r.id, r.host_user_id;
END $function$
;
REVOKE ALL ON FUNCTION public.rooms_due_for_removal(integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rooms_due_for_removal(integer) TO service_role;

-- ── remove one room ─────────────────────────────────────────────────────────
-- true: the room is gone. false: nothing was done (not ended for a day yet,
-- already gone, or its folder in Storage still holds a file).
CREATE OR REPLACE FUNCTION public.remove_closed_room(p_room_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.study_rooms;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO r FROM public.study_rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF r.status <> 'closed' OR r.closed_at IS NULL OR r.closed_at >= now() - interval '24 hours' THEN
    RETURN false;
  END IF;
  -- The folder is built from the room's own ids, never from pdf_path (a value
  -- the host wrote): a host cannot point the clean-up at somebody else's file.
  IF EXISTS (
    SELECT 1 FROM storage.objects o
     WHERE o.bucket_id = 'pdfs'
       AND starts_with(o.name, r.host_user_id::text || '/rooms/' || r.id::text || '/')
  ) THEN
    RETURN false;
  END IF;
  -- Recordings made in the room: the recording worker removes the audio.
  -- (Published ones are also handed over by the delete trigger on
  -- room_voice_notes; this covers uploads that never got that far.)
  UPDATE recording_private.operations
     SET state = CASE WHEN object_path IS NULL THEN 'blocked' ELSE 'deleting' END,
         lease_token = NULL, lease_until = NULL, next_attempt_at = now(), updated_at = now()
   WHERE scope = 'room' AND scope_id = r.id::text AND state IN ('awaiting_upload', 'published');
  DELETE FROM public.study_rooms WHERE id = r.id;
  RETURN true;
END $function$
;
REVOKE ALL ON FUNCTION public.remove_closed_room(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.remove_closed_room(uuid) TO service_role;

-- ── the schedule ────────────────────────────────────────────────────────────
-- Run once per project after deploying the Edge Function "room-cleanup":
--   SELECT public.schedule_room_cleanup('https://<project-ref>.supabase.co');
-- It uses the same invocation token as the recording worker.
CREATE OR REPLACE FUNCTION public.schedule_room_cleanup(p_base_url text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_url text;
BEGIN
  IF p_base_url !~ '^https://[a-z0-9]{20}\.supabase\.co$' THEN
    RAISE EXCEPTION 'Expected https://<project-ref>.supabase.co';
  END IF;
  v_url := p_base_url || '/functions/v1/room-cleanup';
  RETURN cron.schedule('studysync-room-cleanup', '41 * * * *', format($job$
    SELECT net.http_post(
      url := %L,
      headers := jsonb_build_object('Content-Type','application/json',
        'x-worker-token',(SELECT token FROM worker_private.recording_worker_token WHERE id = 1)),
      body := '{}'::jsonb,
      timeout_milliseconds := 55000)
  $job$, v_url));
END $function$
;
REVOKE ALL ON FUNCTION public.schedule_room_cleanup(text) FROM PUBLIC, anon, authenticated, service_role;
