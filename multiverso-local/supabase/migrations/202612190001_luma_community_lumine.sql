BEGIN;

CREATE TABLE prisma_private.community_lumine (
  message uuid PRIMARY KEY REFERENCES prisma_private.community_posts(id) ON DELETE CASCADE,
  thread uuid NOT NULL REFERENCES prisma_private.community_posts(id) ON DELETE CASCADE,
  ticket uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  queued_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  answer text CHECK (length(answer) BETWEEN 1 AND 600),
  answered_at timestamptz
);
ALTER TABLE prisma_private.community_lumine ENABLE ROW LEVEL SECURITY;
CREATE INDEX community_lumine_thread ON prisma_private.community_lumine(thread, answered_at DESC);
REVOKE ALL ON prisma_private.community_lumine FROM PUBLIC, anon, authenticated;

CREATE FUNCTION prisma_private.queue_community_lumine() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE key uuid;
BEGIN
  IF NEW.body ~* '(^|[^[:alnum:]_@])@lumine([^[:alnum:]_]|$)' THEN
    INSERT INTO prisma_private.community_lumine(message,thread)
      VALUES(NEW.id,coalesce(NEW.parent,NEW.id)) RETURNING ticket INTO key;
    PERFORM set_config('luma.community_lumine_ticket',key::text,true);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER community_queue_lumine AFTER INSERT ON prisma_private.community_posts
  FOR EACH ROW EXECUTE FUNCTION prisma_private.queue_community_lumine();
REVOKE ALL ON FUNCTION prisma_private.queue_community_lumine() FROM PUBLIC;

ALTER FUNCTION public.luma_community(jsonb) SET SCHEMA prisma_private;
REVOKE ALL ON FUNCTION prisma_private.luma_community(jsonb) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.luma_community(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  result jsonb;
  key text;
  thread_id uuid;
  responses jsonb;
BEGIN
  PERFORM set_config('luma.community_lumine_ticket','',true);
  result:=prisma_private.luma_community(request);
  IF result ? 'error' OR NOT (result ? 'community') THEN RETURN result; END IF;
  IF request->>'operation'='publish' THEN
    key:=current_setting('luma.community_lumine_ticket',true);
    IF key<>'' THEN result:=jsonb_set(result,'{community,lumineTicket}',to_jsonb(key)); END IF;
  ELSIF request->>'operation'='thread' THEN
    IF request->>'postId' !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN RETURN result; END IF;
    thread_id:=(request->>'postId')::uuid;
    IF nullif(request->>'before','') IS NOT NULL THEN RETURN result; END IF;
    SELECT coalesce(jsonb_agg(to_jsonb(row) ORDER BY row."createdAt" DESC),'[]') INTO responses FROM (
      SELECT ('lumine-' || job.message::text) AS id,job.answer AS text,job.answered_at AS "createdAt",
        jsonb_build_object('id','lumine','name','Lumine','loginName','lumine','color','#313137','bot',true) AS author,
        0 AS likes,false AS liked,0 AS replies
      FROM prisma_private.community_lumine job
      JOIN prisma_private.community_posts post ON post.id=job.message
      JOIN prisma_private.community_profiles profile ON profile.profile_id=post.author AND profile.visible
      WHERE job.thread=thread_id AND job.answer IS NOT NULL
      ORDER BY job.answered_at DESC LIMIT 12
    ) row;
    RETURN jsonb_set(result,'{community,lumineReplies}',responses);
  ELSIF request->>'operation' IN ('feed','profile') AND jsonb_typeof(result#>'{community,posts}')='array' THEN
    SELECT coalesce(jsonb_agg(row.value || jsonb_build_object('replies',
      (row.value->>'replies')::int+(
        SELECT count(*) FROM prisma_private.community_lumine job
        JOIN prisma_private.community_posts post ON post.id=job.message
        JOIN prisma_private.community_profiles profile ON profile.profile_id=post.author AND profile.visible
        WHERE job.thread=(row.value->>'id')::uuid AND job.answer IS NOT NULL
      )) ORDER BY row.ordinality),'[]') INTO responses
    FROM jsonb_array_elements(result#>'{community,posts}') WITH ORDINALITY AS row(value,ordinality);
    RETURN jsonb_set(result,'{community,posts}',responses);
  END IF;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.luma_community(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.luma_community(jsonb) TO anon, authenticated;

CREATE FUNCTION public.luma_lumine_job(job_ticket uuid,reply_text text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  job prisma_private.community_lumine%ROWTYPE;
  payload jsonb;
BEGIN
  IF reply_text IS NOT NULL THEN
    UPDATE prisma_private.community_lumine SET answer=btrim(reply_text),answered_at=now()
    WHERE ticket=job_ticket AND answer IS NULL AND claimed_at>now()-interval '35 seconds'
      AND length(btrim(reply_text)) BETWEEN 1 AND 600;
    RETURN jsonb_build_object('saved',FOUND);
  END IF;
  UPDATE prisma_private.community_lumine SET claimed_at=now()
    WHERE ticket=job_ticket AND answer IS NULL AND queued_at>now()-interval '30 minutes'
      AND (claimed_at IS NULL OR claimed_at<now()-interval '35 seconds')
    RETURNING * INTO job;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT jsonb_strip_nulls(jsonb_build_object('message',post.body,'thread',CASE WHEN root.id<>post.id THEN root.body END,
    'title',coalesce(post.media,root.media)->>'title')) INTO payload
    FROM prisma_private.community_posts post
    JOIN prisma_private.community_posts root ON root.id=job.thread
    JOIN prisma_private.community_profiles writer ON writer.profile_id=post.author AND writer.visible
    JOIN prisma_private.community_profiles owner ON owner.profile_id=root.author AND owner.visible
    WHERE post.id=job.message;
  RETURN payload;
END $$;
REVOKE ALL ON FUNCTION public.luma_lumine_job(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.luma_lumine_job(uuid,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
