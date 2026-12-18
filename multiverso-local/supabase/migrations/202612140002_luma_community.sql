BEGIN;

CREATE TABLE prisma_private.community_profiles (
  profile_id uuid PRIMARY KEY REFERENCES prisma_private.profiles ON DELETE CASCADE,
  visible boolean NOT NULL DEFAULT false,
  list_public boolean NOT NULL DEFAULT false,
  bio text CHECK (bio IS NULL OR length(bio) <= 160)
);
CREATE TABLE prisma_private.community_follows (
  follower uuid REFERENCES prisma_private.community_profiles ON DELETE CASCADE,
  followed uuid REFERENCES prisma_private.community_profiles ON DELETE CASCADE,
  PRIMARY KEY(follower, followed),
  CHECK(follower <> followed)
);
CREATE INDEX community_followers ON prisma_private.community_follows(followed);
CREATE TABLE prisma_private.community_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author uuid NOT NULL REFERENCES prisma_private.community_profiles ON DELETE CASCADE,
  parent uuid REFERENCES prisma_private.community_posts ON DELETE CASCADE,
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 600),
  media jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX community_timeline ON prisma_private.community_posts(created_at DESC) WHERE parent IS NULL;
CREATE INDEX community_author ON prisma_private.community_posts(author, created_at DESC);
CREATE INDEX community_thread ON prisma_private.community_posts(parent, created_at DESC) WHERE parent IS NOT NULL;
CREATE TABLE prisma_private.community_likes (
  post uuid REFERENCES prisma_private.community_posts ON DELETE CASCADE,
  author uuid REFERENCES prisma_private.community_profiles ON DELETE CASCADE,
  PRIMARY KEY(post, author)
);
ALTER TABLE prisma_private.community_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE prisma_private.community_follows ENABLE ROW LEVEL SECURITY;
ALTER TABLE prisma_private.community_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE prisma_private.community_likes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON prisma_private.community_profiles, prisma_private.community_follows,
  prisma_private.community_posts, prisma_private.community_likes FROM PUBLIC, anon, authenticated;

CREATE FUNCTION prisma_private.community_media(item jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
  SELECT CASE WHEN item->>'id' ~ '^[1-9][0-9]{0,14}$' AND item->>'type' IN ('movie','tv') AND length(btrim(item->>'title')) > 0
  THEN jsonb_strip_nulls(jsonb_build_object(
    'id', (item->>'id')::bigint, 'type', item->>'type', 'title', left(btrim(item->>'title'),150),
    'year', CASE WHEN item->>'year' ~ '^[0-9]{4}$' THEN item->>'year' END,
    'poster', CASE WHEN item->>'poster' ~ '^https://(image\.tmdb\.org/t/p/[a-z0-9]+/[a-zA-Z0-9_.-]{1,110}|images\.metahub\.space/poster/[a-z0-9]+/tt[0-9]+/img)$'
      THEN item->>'poster' END,
    'backdrop', CASE WHEN item->>'backdrop' ~ '^https://image\.tmdb\.org/t/p/[a-z0-9]+/[a-zA-Z0-9_.-]{1,110}$' THEN item->>'backdrop' END,
    'imdb', CASE WHEN item->>'imdb' ~ '^tt[0-9]{5,12}$' THEN item->>'imdb' END,
    'metadataSource', CASE WHEN item->>'metadataSource' = 'tvdb' THEN 'tvdb' END))
  END
$$;

CREATE FUNCTION public.luma_community(request jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $community$
DECLARE
  actor uuid;
  target uuid;
  post_id uuid;
  operation text := request->>'operation';
  direction text := request->>'scope';
  query_text text := trim(leading '@' FROM lower(btrim(left(coalesce(request->>'query',''),32))));
  body_text text := btrim(coalesce(request->>'text',''));
  uuid_pattern constant text := '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$';
  own prisma_private.community_profiles%ROWTYPE;
  parent_post prisma_private.community_posts%ROWTYPE;
  attachment jsonb;
  items jsonb;
  person jsonb;
  before_date timestamptz;
BEGIN
  IF coalesce(request->>'profileId','') !~* uuid_pattern OR coalesce(request->>'token','') !~ '^[a-f0-9]{48}$' THEN
    RETURN jsonb_build_object('error','Abre un perfil sincronizado para usar Comunidad.');
  END IF;
  SELECT p.id INTO actor FROM prisma_private.profiles p JOIN prisma_private.sessions s ON s.profile_id=p.id
    WHERE p.id=(request->>'profileId')::uuid AND p.pin_hash IS NOT NULL AND p.login_name IS NOT NULL
      AND s.token_hash=extensions.digest(request->>'token','sha256') AND s.expires_at>now();
  IF actor IS NULL THEN RETURN jsonb_build_object('error','Vuelve a abrir tu perfil con su PIN.'); END IF;

  IF request->>'target' ~* uuid_pattern THEN target := (request->>'target')::uuid; END IF;
  IF request->>'postId' ~* uuid_pattern THEN post_id := (request->>'postId')::uuid; END IF;
  IF operation='preferences' THEN
    INSERT INTO prisma_private.community_profiles(profile_id) VALUES(actor) ON CONFLICT DO NOTHING;
    UPDATE prisma_private.community_profiles SET visible=CASE WHEN jsonb_typeof(request->'visible')='boolean'
      THEN (request->>'visible')::boolean ELSE visible END WHERE profile_id=actor;
    UPDATE prisma_private.community_profiles SET bio=nullif(left(btrim(coalesce(request->>'bio','')),160),'')
      WHERE profile_id=actor AND request ? 'bio';
    IF jsonb_typeof(request->'listPublic')='boolean' THEN
      UPDATE prisma_private.community_profiles SET list_public=visible AND (request->>'listPublic')::boolean WHERE profile_id=actor;
    END IF;
    UPDATE prisma_private.community_profiles SET list_public=false WHERE profile_id=actor AND NOT visible;
  END IF;
  SELECT * INTO own FROM prisma_private.community_profiles WHERE profile_id=actor;

  IF operation IN ('follow','unfollow','publish','like','unlike','remove') AND own.visible IS DISTINCT FROM true THEN
    RETURN jsonb_build_object('error','Activa tu perfil de Comunidad para interactuar.');
  END IF;
  IF operation IN ('follow','unfollow') THEN
    IF operation='unfollow' THEN
      DELETE FROM prisma_private.community_follows WHERE follower=actor AND followed=target;
    ELSIF target<>actor AND EXISTS(SELECT FROM prisma_private.community_profiles WHERE profile_id=target AND visible) THEN
      INSERT INTO prisma_private.community_follows VALUES(actor,target) ON CONFLICT DO NOTHING;
    END IF;
  END IF;
  IF post_id IS NOT NULL THEN
    SELECT post.* INTO parent_post FROM prisma_private.community_posts post
    JOIN prisma_private.community_profiles member ON member.profile_id=post.author
    WHERE post.id=post_id AND post.parent IS NULL AND member.visible;
  END IF;
  IF operation='publish' THEN
    IF length(body_text) NOT BETWEEN 1 AND 600 THEN
      RETURN jsonb_build_object('error','Escribe una publicación de 1 a 600 caracteres.');
    END IF;
    IF request ? 'postId' AND parent_post.id IS NULL THEN
      RETURN jsonb_build_object('error','La publicación ya no está disponible.');
    END IF;
    IF parent_post.id IS NULL AND jsonb_typeof(request->'media')='object' THEN
      attachment:=prisma_private.community_media(request->'media');
      IF attachment IS NULL THEN RETURN jsonb_build_object('error','El título adjunto no es válido.'); END IF;
      attachment:=attachment || jsonb_strip_nulls(jsonb_build_object(
        'season', CASE WHEN request#>>'{media,season}' ~ '^[0-9]{1,4}$' AND request#>>'{media,episode}' ~ '^[1-9][0-9]{0,5}$' AND attachment->>'type'='tv'
          THEN (request#>>'{media,season}')::int END,
        'episode', CASE WHEN request#>>'{media,season}' ~ '^[0-9]{1,4}$' AND request#>>'{media,episode}' ~ '^[1-9][0-9]{0,5}$' AND attachment->>'type'='tv'
          THEN (request#>>'{media,episode}')::int END,
        'seconds', CASE WHEN request#>>'{media,seconds}' ~ '^[0-9]{1,5}$' AND
          (attachment->>'type'='movie' OR (request#>>'{media,season}' ~ '^[0-9]{1,4}$' AND request#>>'{media,episode}' ~ '^[1-9][0-9]{0,5}$'))
          THEN (request#>>'{media,seconds}')::int END));
    END IF;
    PERFORM 1 FROM prisma_private.community_profiles WHERE profile_id=actor AND visible FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('error','Activa tu perfil de Comunidad para publicar.'); END IF;
    IF EXISTS(SELECT FROM prisma_private.community_posts WHERE author=actor AND created_at>now()-interval '3 seconds') THEN
      RETURN jsonb_build_object('error','Espera unos segundos para volver a publicar.');
    END IF;
    INSERT INTO prisma_private.community_posts(author,parent,body,media) VALUES(actor,parent_post.id,body_text,attachment);
  ELSIF operation='remove' THEN
    DELETE FROM prisma_private.community_posts WHERE id=post_id AND author=actor;
  ELSIF operation='like' AND parent_post.id IS NOT NULL THEN
    INSERT INTO prisma_private.community_likes VALUES(post_id,actor) ON CONFLICT DO NOTHING;
  ELSIF operation='unlike' THEN
    DELETE FROM prisma_private.community_likes WHERE post=post_id AND author=actor;
  END IF;

  IF operation='people' THEN
    SELECT coalesce(jsonb_agg(to_jsonb(match)),'[]') INTO items FROM (
      SELECT p.id, left(p.profile->>'name',40) AS name,p.login_name AS "loginName",p.profile->>'color' AS color,
        CASE WHEN length(p.profile->>'avatar')<=20000 THEN p.profile->>'avatar' END AS avatar,member.bio
      FROM prisma_private.community_profiles member JOIN prisma_private.profiles p ON p.id=member.profile_id
      WHERE member.visible AND p.id<>actor AND (query_text='' OR strpos(p.login_name,query_text)>0 OR strpos(lower(p.profile->>'name'),query_text)>0)
        AND (direction IS DISTINCT FROM 'followers' OR EXISTS(SELECT FROM prisma_private.community_follows f WHERE f.follower=p.id AND f.followed=target))
        AND (direction IS DISTINCT FROM 'following' OR EXISTS(SELECT FROM prisma_private.community_follows f WHERE f.follower=target AND f.followed=p.id))
        AND (direction IS NULL OR EXISTS(SELECT FROM prisma_private.community_profiles cp WHERE cp.profile_id=target AND cp.visible))
      ORDER BY CASE WHEN p.login_name=query_text THEN 0 WHEN left(p.login_name,length(query_text))=query_text THEN 1 ELSE 2 END,p.login_name LIMIT 30
    ) match;
    RETURN jsonb_build_object('community',jsonb_build_object('people',items));
  END IF;
  IF operation='profile' THEN
    SELECT jsonb_strip_nulls(jsonb_build_object('id',p.id,'name',left(p.profile->>'name',40),'loginName',p.login_name,
      'color',p.profile->>'color','avatar',CASE WHEN length(p.profile->>'avatar')<=64000 THEN p.profile->>'avatar' END,'bio',member.bio,
      'isFollowing',EXISTS(SELECT FROM prisma_private.community_follows f WHERE f.follower=actor AND f.followed=p.id),
      'followers',(SELECT count(*) FROM prisma_private.community_follows f JOIN prisma_private.community_profiles visible ON visible.profile_id=f.follower AND visible.visible WHERE f.followed=p.id),
      'following',(SELECT count(*) FROM prisma_private.community_follows f JOIN prisma_private.community_profiles visible ON visible.profile_id=f.followed AND visible.visible WHERE f.follower=p.id),
      'watchlist',CASE WHEN member.list_public OR p.id=actor THEN (
        SELECT coalesce(jsonb_agg(clean ORDER BY authored_at DESC, id),'[]') FROM (
          SELECT prisma_private.community_media(doc.data::jsonb) AS clean, doc.authored_at, doc.id
          FROM prisma_private.documents doc
          WHERE doc.profile_id=p.id AND doc.kind='watchlist' AND doc.data IS NOT NULL
          ORDER BY doc.authored_at DESC, doc.id LIMIT 60
        ) titles WHERE clean IS NOT NULL
      ) END))
    INTO person FROM prisma_private.community_profiles member JOIN prisma_private.profiles p ON p.id=member.profile_id
    WHERE p.id=target AND member.visible;
    IF person IS NULL THEN RETURN jsonb_build_object('error','Este perfil de Comunidad no está disponible.'); END IF;
  END IF;

  IF operation IN ('feed','profile','thread') THEN
    IF operation='thread' AND parent_post.id IS NULL THEN RETURN jsonb_build_object('error','La publicación ya no está disponible.'); END IF;
    IF request->>'before' ~ '^\d{4}-\d\d-\d\dT[0-9:.+Z-]{8,30}$' THEN
      BEGIN before_date:=(request->>'before')::timestamptz; EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN before_date:=NULL; END;
    END IF;
    SELECT coalesce(jsonb_agg(to_jsonb(row) ORDER BY row."createdAt" DESC),'[]') INTO items FROM (
      SELECT post.id, post.body AS text, post.media, post.created_at AS "createdAt",
        jsonb_strip_nulls(jsonb_build_object('id',p.id,'name',left(p.profile->>'name',40),'loginName',p.login_name,
          'color',p.profile->>'color','avatar',CASE WHEN length(p.profile->>'avatar')<=20000 THEN p.profile->>'avatar' END,
          'bio',member.bio)) AS author,
        (SELECT count(*) FROM prisma_private.community_likes l JOIN prisma_private.community_profiles likers ON likers.profile_id=l.author AND likers.visible WHERE l.post=post.id) AS likes,
        EXISTS(SELECT FROM prisma_private.community_likes WHERE post=post.id AND author=actor) AS liked,
        (SELECT count(*) FROM prisma_private.community_posts reply JOIN prisma_private.community_profiles writers ON writers.profile_id=reply.author AND writers.visible WHERE reply.parent=post.id) AS replies
      FROM prisma_private.community_posts post JOIN prisma_private.community_profiles member ON member.profile_id=post.author AND member.visible
      JOIN prisma_private.profiles p ON p.id=post.author
      WHERE (CASE WHEN operation='thread' THEN post.parent=post_id ELSE post.parent IS NULL END)
        AND (operation<>'profile' OR post.author=target)
        AND (operation<>'feed' OR direction IS DISTINCT FROM 'following' OR post.author=actor OR EXISTS(
          SELECT FROM prisma_private.community_follows f WHERE f.follower=actor AND f.followed=post.author))
        AND (before_date IS NULL OR post.created_at<before_date)
      ORDER BY post.created_at DESC LIMIT 24
    ) row;
  END IF;
  RETURN jsonb_build_object('community',jsonb_strip_nulls(jsonb_build_object(
    'visible',coalesce(own.visible,false),'listPublic',coalesce(own.list_public,false),'bio',own.bio,'posts',items,'person',person)));
END
$community$;

REVOKE ALL ON FUNCTION prisma_private.community_media(jsonb), public.luma_community(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.luma_community(jsonb) TO anon, authenticated;

COMMIT;
