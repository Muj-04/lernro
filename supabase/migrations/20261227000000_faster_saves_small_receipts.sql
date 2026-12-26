-- Saving a page: a delete that can use an index, and receipts that stay small.
--
-- 1. replace_study_collection_v2 removed the old rows of a page with
--      DELETE ... WHERE to_jsonb(r) @> scope
--    That turns every row of the table, for every user, into JSON to compare
--    it, on every save. The cost grew with everybody's data, not with the
--    user's. The same rows are now named by their columns, so the existing
--    (document, user, generation) indexes find them.
-- 2. Each save kept a full copy of what was saved in
--    document_collection_receipts.payload, for ever. A receipt only has to
--    answer "was this exact save already applied?", so it now keeps a SHA-256
--    of the saved rows instead, and a nightly job removes receipts older than
--    30 days. A device that repeats a save after that gets the ordinary
--    "somebody saved in between" answer and reloads the page; nothing is
--    applied twice.

-- ── receipts: a fingerprint instead of a copy ───────────────────────────────
ALTER TABLE public.document_collection_receipts
  ADD COLUMN IF NOT EXISTS payload_hash text,
  ADD COLUMN IF NOT EXISTS created_at timestamp with time zone NOT NULL DEFAULT now();

UPDATE public.document_collection_receipts
   SET payload_hash = encode(sha256(convert_to(payload::text, 'UTF8')), 'hex')
 WHERE payload_hash IS NULL;

ALTER TABLE public.document_collection_receipts ALTER COLUMN payload_hash SET NOT NULL;
ALTER TABLE public.document_collection_receipts DROP COLUMN IF EXISTS payload;

COMMENT ON COLUMN public.document_collection_receipts.payload_hash IS
  'SHA-256 (hex) of the saved rows as jsonb text. Tells a repeated save from a reused write id.';
COMMENT ON COLUMN public.document_collection_receipts.created_at IS
  'When the save was applied. Receipts older than 30 days are removed by the job studysync-purge-save-receipts.';

-- ── the save function ───────────────────────────────────────────────────────
-- Unchanged from the baseline except for the receipt comparison, the DELETE
-- and the receipt INSERT. Signature and grants are the same.
CREATE OR REPLACE FUNCTION public.replace_study_collection_v2(p_collection text, p_document_id text, p_generation uuid, p_page_key text, p_expected_revision bigint, p_write_id uuid, p_rows jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE uid uuid:=auth.uid(); definition record; page text:=coalesce(p_page_key,''); current_revision bigint;
 receipt public.document_collection_receipts%ROWTYPE; scope jsonb; rows_to_write jsonb; suffix text:=''; rows_hash text;
BEGIN
 IF uid IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 IF p_write_id IS NULL OR p_expected_revision IS NULL OR p_expected_revision<0 OR jsonb_typeof(p_rows) IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'Write ID, nonnegative expected revision and row array required' USING ERRCODE='22023';
 END IF;
 SELECT * INTO definition FROM public.document_collection_definition(p_collection);
 IF definition.page_column IS NOT NULL AND (p_page_key IS NULL OR p_page_key='') THEN RAISE EXCEPTION 'Page key required' USING ERRCODE='22023'; END IF;
 IF definition.page_column IS NULL AND page<>'' THEN RAISE EXCEPTION 'Whole collection requires an empty page key' USING ERRCODE='22023'; END IF;
 IF p_collection IN ('drawings','page_image_annotations','session_state') AND jsonb_array_length(p_rows)>1 THEN RAISE EXCEPTION 'Singleton scope requires at most one row' USING ERRCODE='22023'; END IF;
 PERFORM public.assert_document_generation(p_document_id,p_generation,uid);
 PERFORM pg_advisory_xact_lock(hashtextextended('document-write:'||uid::text||':'||p_write_id::text,0));
 rows_hash:=encode(sha256(convert_to(p_rows::text,'UTF8')),'hex');
 SELECT * INTO receipt FROM public.document_collection_receipts WHERE user_id=uid AND write_id=p_write_id;
 IF FOUND THEN
  IF receipt.document_id<>p_document_id OR receipt.generation<>p_generation OR receipt.collection<>p_collection OR receipt.page_key<>page OR receipt.expected_revision<>p_expected_revision OR receipt.payload_hash<>rows_hash THEN
   RAISE EXCEPTION 'Write ID reused with different payload or scope' USING ERRCODE='PDC02';
  END IF;
  RETURN receipt.revision;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('document-collection:'||uid::text||':'||p_document_id||':'||p_generation::text||':'||p_collection,0));
 -- Locking the revision row also serializes authorized ancillary row mutations. An
 -- ordinary deadlock/serialization error is retryable; it never commits a stale
 -- replacement. Session state has a single row per owner, across documents.
 IF p_collection='session_state' THEN PERFORM pg_advisory_xact_lock(hashtextextended('document-session:'||uid::text,0)); END IF;
 INSERT INTO public.document_collection_revisions(user_id,document_id,generation,collection,page_key,revision)
  VALUES(uid,p_document_id,p_generation,p_collection,page,0) ON CONFLICT DO NOTHING;
 SELECT revision INTO current_revision FROM public.document_collection_revisions
  WHERE user_id=uid AND document_id=p_document_id AND generation=p_generation AND collection=p_collection AND page_key=page FOR UPDATE;
 IF current_revision<>p_expected_revision THEN RAISE EXCEPTION 'Document collection revision conflict' USING ERRCODE='PDC01'; END IF;
 scope:=jsonb_build_object('user_id',uid,definition.doc_column,p_document_id,'document_generation',p_generation);
 IF definition.page_column IS NOT NULL THEN
  scope:=scope||jsonb_build_object(definition.page_column,CASE WHEN definition.page_column IN ('page_num','page_number') THEN to_jsonb(page::integer) ELSE to_jsonb(page) END);
 END IF;
 SELECT coalesce(jsonb_agg(value||scope||CASE WHEN p_collection IN ('drawings','page_image_annotations','session_state') THEN jsonb_build_object('updated_at',now()) ELSE '{}'::jsonb END||CASE
  WHEN p_collection='flashcards' THEN jsonb_build_object('id',coalesce(value->>'id',gen_random_uuid()::text),'deck_id',NULL)
  WHEN p_collection='drawings' THEN jsonb_build_object('id',uid::text||'_'||p_document_id||'_'||page)
  ELSE '{}'::jsonb END),'[]'::jsonb) INTO rows_to_write FROM jsonb_array_elements(p_rows);
 -- The rows of this scope, named by their columns (the same rows the old
 -- row-to-JSON comparison matched), so the (document, user, generation) index applies.
 IF definition.page_column IS NULL THEN
  EXECUTE format('DELETE FROM public.%I WHERE user_id=$1 AND %I=$2 AND document_generation=$3',p_collection,definition.doc_column)
   USING uid,p_document_id,p_generation;
 ELSIF definition.page_column IN ('page_num','page_number') THEN
  EXECUTE format('DELETE FROM public.%I WHERE user_id=$1 AND %I=$2 AND document_generation=$3 AND %I=$4',p_collection,definition.doc_column,definition.page_column)
   USING uid,p_document_id,p_generation,page::integer;
 ELSE
  EXECUTE format('DELETE FROM public.%I WHERE user_id=$1 AND %I=$2 AND document_generation=$3 AND %I=$4',p_collection,definition.doc_column,definition.page_column)
   USING uid,p_document_id,p_generation,page;
 END IF;
 IF p_collection='session_state' THEN suffix:=' ON CONFLICT(user_id) DO UPDATE SET doc_id=excluded.doc_id,document_generation=excluded.document_generation,virtual_index=excluded.virtual_index,updated_at=excluded.updated_at'; END IF;
 EXECUTE format('INSERT INTO public.%I (%s) SELECT %s FROM jsonb_populate_recordset(NULL::public.%I,$1)%s',p_collection,definition.write_columns,definition.write_columns,p_collection,suffix) USING rows_to_write;
 -- An empty-to-empty acknowledged clear also advances the revision. Other
 -- authorized row mutations may advance it more than once; clients treat it opaque.
 UPDATE public.document_collection_revisions SET revision=revision+1
  WHERE user_id=uid AND document_id=p_document_id AND generation=p_generation AND collection=p_collection AND page_key=page RETURNING revision INTO current_revision;
 INSERT INTO public.document_collection_receipts(user_id,write_id,document_id,generation,collection,page_key,expected_revision,payload_hash,revision)
  VALUES(uid,p_write_id,p_document_id,p_generation,p_collection,page,p_expected_revision,rows_hash,current_revision);
 RETURN current_revision;
END $function$
;

-- ── old receipts are removed every night ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.purge_old_save_receipts()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_removed integer;
BEGIN
  DELETE FROM public.document_collection_receipts WHERE created_at < now() - interval '30 days';
  GET DIAGNOSTICS v_removed = ROW_COUNT;
  RETURN v_removed;
END $function$
;
REVOKE ALL ON FUNCTION public.purge_old_save_receipts() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.purge_old_save_receipts() TO service_role;

SELECT cron.schedule('studysync-purge-save-receipts', '23 3 * * *', 'SELECT public.purge_old_save_receipts();');
