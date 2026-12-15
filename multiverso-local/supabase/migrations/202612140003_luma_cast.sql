BEGIN;

CREATE TABLE prisma_private.cast_receivers (
  profile_id uuid NOT NULL REFERENCES prisma_private.profiles ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[0-9]{6}$'),
  ticket_hash bytea NOT NULL,
  expires_at timestamptz NOT NULL,
  playback jsonb,
  PRIMARY KEY (profile_id, code),
  UNIQUE (profile_id, ticket_hash)
);
CREATE INDEX cast_receivers_expiry ON prisma_private.cast_receivers(expires_at);
ALTER TABLE prisma_private.cast_receivers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON prisma_private.cast_receivers FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.luma_cast(request jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $cast$
DECLARE
  actor uuid;
  action text := request->>'operation';
  pair_code text := request->>'code';
  pair_ticket text := request->>'ticket';
  ticket_digest bytea;
  valid_until timestamptz;
  current_receiver prisma_private.cast_receivers%ROWTYPE;
  input jsonb := request->'playback';
  playback_data jsonb;
  media_type text := input->>'type';
  title text := left(btrim(input->>'title'),180);
  position_seconds numeric;
BEGIN
  IF coalesce(request->>'profileId','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    OR coalesce(request->>'token','') !~ '^[a-f0-9]{48}$' THEN
    RETURN jsonb_build_object('error','Abre el mismo perfil sincronizado en los dos dispositivos.');
  END IF;
  SELECT p.id INTO actor FROM prisma_private.profiles p JOIN prisma_private.sessions s ON s.profile_id=p.id
    WHERE p.id=(request->>'profileId')::uuid AND p.pin_hash IS NOT NULL AND p.login_name IS NOT NULL
      AND s.token_hash=extensions.digest(request->>'token','sha256') AND s.expires_at>now();
  IF actor IS NULL THEN RETURN jsonb_build_object('error','Vuelve a abrir tu perfil con su PIN.'); END IF;

  IF action IN ('open','poll','cancel') THEN
    IF coalesce(pair_ticket,'') !~ '^[a-f0-9]{64}$' THEN
      RETURN jsonb_build_object('error','Abre un código nuevo en el dispositivo receptor.');
    END IF;
    ticket_digest:=extensions.digest(pair_ticket,'sha256');
  END IF;

  IF action='open' THEN
    PERFORM 1 FROM prisma_private.profiles WHERE id=actor FOR UPDATE;
    DELETE FROM prisma_private.cast_receivers WHERE expires_at<=clock_timestamp();
    SELECT * INTO current_receiver FROM prisma_private.cast_receivers WHERE profile_id=actor AND ticket_hash=ticket_digest;
    IF FOUND THEN RETURN jsonb_build_object('cast',jsonb_build_object('code',current_receiver.code,'expiresAt',current_receiver.expires_at)); END IF;
    IF (SELECT count(*) FROM prisma_private.cast_receivers WHERE profile_id=actor)>=5 THEN
      RETURN jsonb_build_object('error','Cierra una pantalla receptora o espera a que venza su código.');
    END IF;
    valid_until:=clock_timestamp()+interval '5 minutes';
    LOOP
      pair_code:=lpad(floor(random()*1000000)::int::text,6,'0');
      INSERT INTO prisma_private.cast_receivers(profile_id,code,ticket_hash,expires_at)
        VALUES(actor,pair_code,ticket_digest,valid_until) ON CONFLICT DO NOTHING;
      EXIT WHEN FOUND;
    END LOOP;
    RETURN jsonb_build_object('cast',jsonb_build_object('code',pair_code,'expiresAt',valid_until));
  ELSIF action='poll' THEN
    SELECT * INTO current_receiver FROM prisma_private.cast_receivers
      WHERE profile_id=actor AND ticket_hash=ticket_digest AND expires_at>clock_timestamp();
    IF NOT FOUND THEN RETURN jsonb_build_object('cast',jsonb_build_object('expired',true)); END IF;
    RETURN jsonb_build_object('cast',jsonb_strip_nulls(jsonb_build_object('playback',current_receiver.playback)));
  ELSIF action='cancel' THEN
    DELETE FROM prisma_private.cast_receivers WHERE profile_id=actor AND ticket_hash=ticket_digest;
    RETURN jsonb_build_object('cast','{}'::jsonb);
  ELSIF action='send' THEN
    IF coalesce(pair_code,'') !~ '^[0-9]{6}$' THEN
      RETURN jsonb_build_object('error','Escribe los seis dígitos que muestra la TV.');
    END IF;
    IF coalesce(length(title),0)=0 THEN RETURN jsonb_build_object('error','El título no se puede enviar.'); END IF;
    IF media_type='live' THEN
      IF coalesce(input->>'providerId','') !~ '^[a-zA-Z0-9_-]{1,100}$'
        OR coalesce(length(input->>'channelId'),0) NOT BETWEEN 1 AND 300
        OR coalesce(input->>'channelId','') ~ '[:][/][/]'
        OR coalesce(input->>'channelType','') !~ '^[a-zA-Z0-9 _-]{1,50}$' THEN
        RETURN jsonb_build_object('error','Este canal requiere un complemento configurado en la TV.');
      END IF;
      playback_data:=jsonb_build_object('type','live','title',title,'providerId',input->>'providerId',
        'channelId',input->>'channelId','channelType',input->>'channelType','providerName',nullif(left(btrim(input->>'providerName'),80),''));
    ELSIF media_type IN ('movie','tv') THEN
      IF coalesce(input->>'id','') !~ '^[1-9][0-9]{0,14}$' OR (media_type='tv' AND (
        coalesce(input->>'season','') !~ '^[0-9]{1,4}$' OR coalesce(input->>'episode','') !~ '^[1-9][0-9]{0,5}$')) THEN
        RETURN jsonb_build_object('error','Elige un episodio o película para enviar.');
      END IF;
      position_seconds:=CASE WHEN input->>'seconds' ~ '^[0-9]{1,6}([.][0-9]{1,3})?$' THEN (input->>'seconds')::numeric ELSE 0 END;
      playback_data:=jsonb_strip_nulls(jsonb_build_object('type',media_type,'title',title,'id',(input->>'id')::bigint,
        'seconds',position_seconds,
        'season',CASE WHEN media_type='tv' THEN (input->>'season')::int END,
        'episode',CASE WHEN media_type='tv' THEN (input->>'episode')::int END,
        'imdb',CASE WHEN input->>'imdb' ~ '^tt[0-9]{5,12}$' THEN input->>'imdb' END,
        'year',CASE WHEN input->>'year' ~ '^[0-9]{4}$' THEN input->>'year' END,
        'metadataSource',CASE WHEN input->>'metadataSource'='tvdb' THEN 'tvdb' END));
    ELSE RETURN jsonb_build_object('error','El formato de este contenido no se puede enviar.');
    END IF;

    UPDATE prisma_private.cast_receivers SET playback=playback_data, expires_at=least(expires_at,clock_timestamp()+interval '45 seconds')
      WHERE profile_id=actor AND code=pair_code AND expires_at>clock_timestamp() AND playback IS NULL;
    IF NOT FOUND THEN RETURN jsonb_build_object('error','El código ya venció o pertenece a otro perfil.'); END IF;
    RETURN jsonb_build_object('cast',jsonb_build_object('sent',true));
  END IF;
  RETURN jsonb_build_object('error','Acción de transmisión desconocida.');
END
$cast$;

REVOKE ALL ON FUNCTION public.luma_cast(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.luma_cast(jsonb) TO anon, authenticated;

COMMIT;
