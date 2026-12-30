BEGIN;

CREATE TABLE IF NOT EXISTS prisma_private.direct_conversations (
  group_id uuid PRIMARY KEY REFERENCES prisma_private.social_groups(id) ON DELETE CASCADE,
  first_id uuid NOT NULL REFERENCES prisma_private.profiles(id) ON DELETE CASCADE,
  second_id uuid NOT NULL REFERENCES prisma_private.profiles(id) ON DELETE CASCADE,
  CHECK (first_id < second_id), UNIQUE (first_id,second_id)
);
ALTER TABLE prisma_private.direct_conversations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON prisma_private.direct_conversations FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION prisma_private.luma_direct_members_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $guard$
BEGIN
  IF EXISTS (SELECT FROM prisma_private.direct_conversations d WHERE d.group_id=NEW.group_id
    AND NEW.profile_id NOT IN (d.first_id,d.second_id)) THEN
    RAISE EXCEPTION 'Una conversacion privada solo admite dos participantes.';
  END IF;
  RETURN NEW;
END;
$guard$;
REVOKE ALL ON FUNCTION prisma_private.luma_direct_members_guard() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS luma_direct_members_guard ON prisma_private.social_members;
CREATE TRIGGER luma_direct_members_guard BEFORE INSERT OR UPDATE ON prisma_private.social_members
FOR EACH ROW EXECUTE FUNCTION prisma_private.luma_direct_members_guard();

CREATE OR REPLACE FUNCTION public.luma_social_chat(request jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,extensions AS $chat$
DECLARE
  action text := request->>'action';
  id_pattern constant text := '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$';
  actor uuid;
  person uuid;
  first_person uuid;
  second_person uuid;
  group_key uuid;
  group_name text := btrim(coalesce(request->>'name',''));
  selected_people uuid[] := ARRAY[]::uuid[];
  result jsonb;
  contacts jsonb;
BEGIN
  IF coalesce(request->>'profileId','') !~* id_pattern OR coalesce(request->>'token','') !~ '^[a-f0-9]{48}$' THEN
    RETURN jsonb_build_object('error','Abre tu perfil con su PIN.');
  END IF;
  SELECT p.id INTO actor FROM prisma_private.profiles p JOIN prisma_private.sessions s ON s.profile_id=p.id
  WHERE p.id=(request->>'profileId')::uuid AND p.pin_hash IS NOT NULL AND p.login_name IS NOT NULL
    AND s.token_hash=extensions.digest(request->>'token','sha256') AND s.expires_at>now();
  IF actor IS NULL THEN RETURN jsonb_build_object('error','Vuelve a abrir tu perfil con su PIN.'); END IF;

  IF action='social-directory' THEN
    SELECT coalesce(jsonb_agg(to_jsonb(contact) ORDER BY lower(contact.name),contact.id),'[]') INTO contacts FROM (
      SELECT id,profile->>'name' AS name,login_name AS "loginName",profile->>'color' AS color,
       CASE WHEN length(profile->>'avatar')<=180000 THEN profile->>'avatar' END AS avatar
      FROM prisma_private.profiles WHERE id<>actor AND pin_hash IS NOT NULL AND login_name IS NOT NULL
      ORDER BY lower(profile->>'name'),id LIMIT 200
    ) contact;
    RETURN jsonb_build_object('users',contacts);
  ELSIF action='social-list' THEN
    result:=prisma_private.luma_social(actor,request);
    IF result ? 'error' THEN RETURN result; END IF;
    SELECT coalesce(jsonb_agg(item || CASE WHEN d.group_id IS NULL THEN '{}'::jsonb ELSE
      jsonb_build_object('direct',true,'peer',jsonb_build_object('id',p.id,'name',p.profile->>'name','loginName',p.login_name,
        'color',p.profile->>'color')) END ORDER BY item->>'name'),'[]') INTO contacts
    FROM jsonb_array_elements(coalesce(result->'groups','[]'::jsonb)) item
    LEFT JOIN prisma_private.direct_conversations d ON d.group_id=(item->>'id')::uuid
    LEFT JOIN prisma_private.profiles p ON p.id=CASE WHEN d.first_id=actor THEN d.second_id ELSE d.first_id END;
    RETURN jsonb_build_object('groups',contacts);
  ELSIF action='social-direct' THEN
    IF coalesce(request->>'person','') !~* id_pattern THEN RETURN jsonb_build_object('error','Elige un contacto.'); END IF;
    person:=(request->>'person')::uuid;
    IF person=actor OR NOT EXISTS (SELECT FROM prisma_private.profiles WHERE id=person AND pin_hash IS NOT NULL AND login_name IS NOT NULL) THEN
      RETURN jsonb_build_object('error','Ese contacto no esta disponible.');
    END IF;
    first_person:=least(actor,person);second_person:=greatest(actor,person);
    PERFORM pg_advisory_xact_lock(hashtextextended(first_person::text||second_person::text,78644));
    SELECT group_id INTO group_key FROM prisma_private.direct_conversations WHERE first_id=first_person AND second_id=second_person;
    IF group_key IS NULL THEN
      INSERT INTO prisma_private.social_groups(owner_id,name) VALUES(actor,'Mensaje directo') RETURNING id INTO group_key;
      INSERT INTO prisma_private.direct_conversations VALUES(group_key,first_person,second_person);
    END IF;
    INSERT INTO prisma_private.social_members(group_id,profile_id,accepted) VALUES(group_key,actor,true),(group_key,person,true)
      ON CONFLICT(group_id,profile_id) DO UPDATE SET accepted=true;
    RETURN jsonb_build_object('group',group_key);
  ELSIF action='social-create' THEN
    IF length(group_name) NOT BETWEEN 1 AND 60 THEN RETURN jsonb_build_object('error','Escribe un nombre para el grupo.'); END IF;
    IF request ? 'people' THEN
      IF jsonb_typeof(request->'people')<>'array' THEN RETURN jsonb_build_object('error','Elige contactos validos.'); END IF;
      IF jsonb_array_length(request->'people')>20 THEN RETURN jsonb_build_object('error','Puedes invitar hasta 20 contactos a la vez.'); END IF;
      IF EXISTS(SELECT FROM jsonb_array_elements_text(request->'people') value WHERE value !~* id_pattern) THEN
        RETURN jsonb_build_object('error','Elige contactos validos.');
      END IF;
      SELECT coalesce(array_agg(DISTINCT value::uuid),ARRAY[]::uuid[]) INTO selected_people FROM jsonb_array_elements_text(request->'people') value;
      IF EXISTS(SELECT FROM unnest(selected_people) selected WHERE selected=actor OR NOT EXISTS(SELECT FROM prisma_private.profiles p WHERE p.id=selected AND p.pin_hash IS NOT NULL AND p.login_name IS NOT NULL)) THEN
        RETURN jsonb_build_object('error','Uno de los contactos ya no esta disponible.');
      END IF;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(actor::text,78642));
    IF (SELECT count(*) FROM prisma_private.social_groups g WHERE g.owner_id=actor AND NOT EXISTS(SELECT FROM prisma_private.direct_conversations d WHERE d.group_id=g.id))>=12 THEN
      RETURN jsonb_build_object('error','Ya tienes 12 grupos creados.');
    END IF;
    INSERT INTO prisma_private.social_groups(owner_id,name) VALUES(actor,group_name) RETURNING id INTO group_key;
    INSERT INTO prisma_private.social_members(group_id,profile_id,accepted) VALUES(group_key,actor,true);
    INSERT INTO prisma_private.social_members(group_id,profile_id,accepted) SELECT group_key,person_id,false FROM unnest(selected_people) person_id;
    RETURN jsonb_build_object('group',group_key);
  ELSIF action IN ('social-chat','social-send','social-react','social-accept','social-leave','social-invite') THEN
    IF coalesce(request->>'group','') ~* id_pattern THEN group_key:=(request->>'group')::uuid; END IF;
    IF action IN ('social-invite','social-leave') AND EXISTS(SELECT FROM prisma_private.direct_conversations WHERE group_id=group_key) THEN
      RETURN jsonb_build_object('error','Esta es una conversacion privada.');
    END IF;
    RETURN prisma_private.luma_social(actor,request);
  END IF;
  RETURN jsonb_build_object('error','Accion de chat desconocida.');
END;
$chat$;
REVOKE ALL ON FUNCTION public.luma_social_chat(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.luma_social_chat(jsonb) TO anon,authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
