-- Friend requests: a declined request is gone, one row per pair of people,
-- and the indexes that every page was missing.
--
-- 1. Declining a request set its status to 'rejected' and kept the row. The
--    sender then saw "Add" again, and sending hit UNIQUE (requester_id,
--    receiver_id): they could never ask that person again, and nothing told
--    them why. A declined request is now deleted. What stops somebody asking
--    over and over is already there: three requests to the same person a day
--    (friendships_limit_requests), and blocking.
--
-- 2. UNIQUE (requester_id, receiver_id) allowed two rows for one pair, one in
--    each direction: two "friendships" between the same two people, or a
--    pending request facing an accepted one. One row per pair now, whichever
--    way it was sent.
--
-- 3. A request that no longer exists (withdrawn, declined, or ended by a
--    block) left its notification behind, with Accept and Decline buttons that
--    did nothing. The notification goes with the request.
--
-- 4. Indexes for queries that run on every page and had none.

-- ── 1. a declined request is deleted ─────────────────────────────────────────
DELETE FROM public.friendships WHERE status = 'rejected';

-- Browsers that still run the earlier version of the app decline by setting
-- the status. The outcome is the same: the row goes.
CREATE OR REPLACE FUNCTION public.drop_declined_friend_request() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.friendships WHERE id = NEW.id;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.drop_declined_friend_request() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS friendships_drop_declined ON public.friendships;
CREATE TRIGGER friendships_drop_declined AFTER UPDATE OF status ON public.friendships
  FOR EACH ROW WHEN (NEW.status = 'rejected')
  EXECUTE FUNCTION public.drop_declined_friend_request();

-- ── 2. one row per pair ──────────────────────────────────────────────────────
-- If a pair has a row in each direction, keep the accepted one, else the older.
DELETE FROM public.friendships f
 USING public.friendships other
 WHERE f.requester_id = other.receiver_id
   AND f.receiver_id = other.requester_id
   AND f.id <> other.id
   AND (
     (other.status = 'accepted' AND f.status <> 'accepted')
     OR (other.status = f.status AND (other.created_at, other.id) < (f.created_at, f.id))
   );

CREATE UNIQUE INDEX IF NOT EXISTS friendships_one_per_pair
  ON public.friendships (LEAST(requester_id, receiver_id), GREATEST(requester_id, receiver_id));

-- "Requests sent to me" had no index (the old unique index starts with the sender).
CREATE INDEX IF NOT EXISTS friendships_receiver_idx ON public.friendships (receiver_id, status);

-- ── 3. the notification goes with the request ────────────────────────────────
CREATE OR REPLACE FUNCTION public.clear_friend_request_notification() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.notifications n
   WHERE n.user_id = OLD.receiver_id
     AND n.type = 'friend_request'
     AND n.data ->> 'friendship_id' = OLD.id::text;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.clear_friend_request_notification() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS friendships_clear_request_notification ON public.friendships;
CREATE TRIGGER friendships_clear_request_notification AFTER DELETE ON public.friendships
  FOR EACH ROW EXECUTE FUNCTION public.clear_friend_request_notification();

-- Notifications whose request is already gone.
DELETE FROM public.notifications n
 WHERE n.type = 'friend_request'
   AND NOT EXISTS (SELECT 1 FROM public.friendships f WHERE f.id::text = n.data ->> 'friendship_id');

-- ── 4. indexes for every-page queries ────────────────────────────────────────
-- The bell: newest notifications of one user. The table had only its primary key.
CREATE INDEX IF NOT EXISTS notifications_user_newest_idx ON public.notifications (user_id, created_at DESC);
-- Streak, "today" and the weekly total: one user's sessions by start time.
CREATE INDEX IF NOT EXISTS study_sessions_user_started_idx ON public.study_sessions (user_id, started_at);
-- Global search, the dashboard summary and the data export read these by user.
CREATE INDEX IF NOT EXISTS text_notes_user_idx ON public.text_notes (user_id);
CREATE INDEX IF NOT EXISTS voice_notes_user_idx ON public.voice_notes (user_id);
CREATE INDEX IF NOT EXISTS bookmarks_user_idx ON public.bookmarks (user_id);
