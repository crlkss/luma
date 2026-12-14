BEGIN;

CREATE TABLE IF NOT EXISTS prisma_private.profile_showcases (
  profile_id uuid PRIMARY KEY REFERENCES prisma_private.profiles ON DELETE CASCADE,
  avatar_key text CHECK (avatar_key IS NULL OR avatar_key ~ '^(luma|anilist|jikan|tvmaze):[a-z0-9-]{1,70}$'),
  banner jsonb
);
CREATE TABLE IF NOT EXISTS prisma_private.profile_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id uuid NOT NULL REFERENCES prisma_private.profiles ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 100),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 600),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS profile_reviews_recent ON prisma_private.profile_reviews(author_id, created_at DESC);
ALTER TABLE prisma_private.profile_showcases ENABLE ROW LEVEL SECURITY;
ALTER TABLE prisma_private.profile_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON prisma_private.profile_showcases, prisma_private.profile_reviews FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.luma_profile(request jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog, extensions AS $profile$
DECLARE
  action text := request->>'action';
  id_pattern constant text := '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$';
  actor uuid;
  actor_group uuid;
  target uuid;
  card jsonb;
  review_rows jsonb;
  contacts jsonb;
  banner_data jsonb := nullif(request->'banner','null'::jsonb);
  avatar_key_value text := nullif(request->>'avatarKey','');
  title_value text := btrim(coalesce(request->>'title',''));
  review_value text := btrim(coalesce(request->>'text',''));
BEGIN
  IF coalesce(request->>'profileId','') !~* id_pattern OR coalesce(request->>'token','') !~ '^[a-f0-9]{48}$' THEN
    RETURN jsonb_build_object('error','Abre tu perfil con su PIN.');
  END IF;
  SELECT p.id,p.group_id INTO actor,actor_group FROM prisma_private.profiles p
  JOIN prisma_private.sessions s ON s.profile_id=p.id
  WHERE p.id=(request->>'profileId')::uuid AND p.pin_hash IS NOT NULL AND p.login_name IS NOT NULL
    AND s.token_hash=extensions.digest(request->>'token','sha256') AND s.expires_at>now();
  IF actor IS NULL THEN RETURN jsonb_build_object('error','Vuelve a abrir tu perfil con su PIN.'); END IF;

  IF action='profile-card-get' THEN
    IF coalesce(request->>'target','') !~* id_pattern THEN
      RETURN jsonb_build_object('error','El perfil ya no está disponible.');
    END IF;
    target := (request->>'target')::uuid;
    SELECT jsonb_build_object('id',p.id,'name',p.profile->>'name','avatar',p.profile->>'avatar',
      'color',p.profile->>'color','loginName',p.login_name,'banner',c.banner)
    INTO card FROM prisma_private.profiles p LEFT JOIN prisma_private.profile_showcases c ON c.profile_id=p.id
    WHERE p.id=target AND p.login_name IS NOT NULL AND (p.group_id=actor_group OR EXISTS(
      SELECT 1 FROM prisma_private.social_members first_member
      JOIN prisma_private.social_members other_member ON other_member.group_id=first_member.group_id
      WHERE first_member.profile_id=actor AND other_member.profile_id=target
        AND first_member.accepted AND other_member.accepted
    ));
    IF card IS NULL THEN RETURN jsonb_build_object('error','Este perfil está disponible para su grupo.'); END IF;
    SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r."createdAt" DESC),'[]'::jsonb) INTO review_rows FROM (
      SELECT id,title,body AS text,created_at AS "createdAt" FROM prisma_private.profile_reviews
      WHERE author_id=target ORDER BY created_at DESC LIMIT 30
    ) r;
    IF actor=target THEN
      SELECT coalesce(jsonb_agg(to_jsonb(p)),'[]'::jsonb) INTO contacts FROM (
        SELECT p.id,p.profile->>'name' AS name,p.login_name AS "loginName",p.profile->>'color' AS color
        FROM prisma_private.profiles p WHERE p.id<>actor AND p.login_name IS NOT NULL
        AND (p.group_id=actor_group OR EXISTS(
          SELECT 1 FROM prisma_private.social_members first_member
          JOIN prisma_private.social_members other_member ON other_member.group_id=first_member.group_id
          WHERE first_member.profile_id=actor AND other_member.profile_id=p.id
            AND first_member.accepted AND other_member.accepted
        ))
        ORDER BY lower(p.profile->>'name'),p.id LIMIT 100
      ) p;
    END IF;
    RETURN jsonb_build_object('card',card || jsonb_strip_nulls(jsonb_build_object('reviews',review_rows,'contacts',contacts)));
  ELSIF action='profile-card-avatar' THEN
    IF avatar_key_value IS NOT NULL AND avatar_key_value !~ '^(luma|anilist|jikan|tvmaze):[a-z0-9-]{1,70}$' THEN
      RETURN jsonb_build_object('error','El identificador del avatar no es válido.');
    END IF;
    INSERT INTO prisma_private.profile_showcases(profile_id,avatar_key) VALUES(actor,avatar_key_value)
      ON CONFLICT(profile_id) DO UPDATE SET avatar_key=excluded.avatar_key;
  ELSIF action='profile-card-banner' THEN
    IF banner_data IS NOT NULL THEN
      IF jsonb_typeof(banner_data)<>'object' OR jsonb_typeof(banner_data->'image') IS DISTINCT FROM 'string'
        OR length(banner_data->>'image')>720000
        OR banner_data->>'image' !~ '^data:image/(webp|png|jpeg|gif);base64,[a-zA-Z0-9+/]+={0,2}$'
        OR (banner_data ? 'motion' AND (
          jsonb_typeof(banner_data->'motion') IS DISTINCT FROM 'string' OR length(banner_data->>'motion')>1450000
          OR banner_data->>'motion' !~ '^data:video/(mp4|quicktime|webm);base64,[a-zA-Z0-9+/]+={0,2}$'))
        OR octet_length(banner_data::text)>2180000 THEN
        RETURN jsonb_build_object('error','El archivo del banner supera el tamaño admitido o tiene un formato inválido.');
      END IF;
      banner_data:=jsonb_strip_nulls(jsonb_build_object('image',banner_data->>'image','motion',banner_data->>'motion'));
    END IF;
    INSERT INTO prisma_private.profile_showcases(profile_id,banner) VALUES(actor,banner_data)
      ON CONFLICT(profile_id) DO UPDATE SET banner=excluded.banner;
  ELSIF action='profile-review-add' THEN
    IF char_length(title_value) NOT BETWEEN 1 AND 100 OR char_length(review_value) NOT BETWEEN 1 AND 600 THEN
      RETURN jsonb_build_object('error','Escribe un título y una opinión de hasta 600 caracteres.');
    END IF;
    PERFORM 1 FROM prisma_private.profiles WHERE id=actor FOR UPDATE;
    IF (SELECT count(*) FROM prisma_private.profile_reviews WHERE author_id=actor)>=30 THEN
      RETURN jsonb_build_object('error','Puedes guardar hasta 30 opiniones. Elimina una antes de publicar otra.');
    END IF;
    IF EXISTS(SELECT 1 FROM prisma_private.profile_reviews WHERE author_id=actor AND created_at>now()-interval '5 seconds') THEN
      RETURN jsonb_build_object('error','Espera unos segundos antes de publicar otra opinión.');
    END IF;
    INSERT INTO prisma_private.profile_reviews(author_id,title,body) VALUES(actor,title_value,review_value);
  ELSIF action='profile-review-remove' THEN
    IF coalesce(request->>'reviewId','') !~* id_pattern THEN RETURN jsonb_build_object('error','La opinión no es válida.'); END IF;
    DELETE FROM prisma_private.profile_reviews WHERE author_id=actor AND id=(request->>'reviewId')::uuid;
  ELSE
    RETURN jsonb_build_object('error','Acción de perfil no reconocida.');
  END IF;
  RETURN jsonb_build_object('ok',true);
END;
$profile$;

REVOKE ALL ON FUNCTION public.luma_profile(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.luma_profile(jsonb) TO anon, authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
