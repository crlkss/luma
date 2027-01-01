BEGIN;
CREATE TABLE IF NOT EXISTS prisma_private.provider_sync_secret(id boolean PRIMARY KEY DEFAULT true CHECK(id), secret text NOT NULL);
INSERT INTO prisma_private.provider_sync_secret(id,secret) VALUES(true,encode(extensions.gen_random_bytes(32),'hex')) ON CONFLICT(id) DO NOTHING;
CREATE TABLE IF NOT EXISTS prisma_private.profile_providers(profile_id uuid PRIMARY KEY REFERENCES prisma_private.profiles ON DELETE CASCADE, encrypted bytea NOT NULL);
ALTER TABLE prisma_private.provider_sync_secret ENABLE ROW LEVEL SECURITY;
ALTER TABLE prisma_private.profile_providers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON prisma_private.provider_sync_secret, prisma_private.profile_providers FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.luma_provider_sync(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,extensions AS $sync$
DECLARE actor uuid; secret_key text; payload jsonb; changes jsonb:=coalesce(request->'changes','{}'::jsonb); entry record; cleaned jsonb;
BEGIN
 IF coalesce(request->>'profileId','') !~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' OR coalesce(request->>'token','') !~ '^[a-f0-9]{48}$' THEN RETURN jsonb_build_object('error','Abre tu perfil con su PIN.'); END IF;
 SELECT p.id INTO actor FROM prisma_private.profiles p JOIN prisma_private.sessions s ON s.profile_id=p.id WHERE p.id=(request->>'profileId')::uuid AND p.pin_hash IS NOT NULL AND p.login_name IS NOT NULL AND s.token_hash=extensions.digest(request->>'token','sha256') AND s.expires_at>now();
 IF actor IS NULL THEN RETURN jsonb_build_object('error','Abre tu perfil con su PIN.'); END IF;
 IF jsonb_typeof(changes)<>'object' OR octet_length(changes::text)>400000 THEN RETURN jsonb_build_object('error','Configuración de fuentes inválida.'); END IF;
 SELECT secret INTO secret_key FROM prisma_private.provider_sync_secret WHERE id=true;
 PERFORM 1 FROM prisma_private.profiles WHERE id=actor FOR UPDATE;
 SELECT extensions.pgp_sym_decrypt(encrypted,secret_key)::jsonb INTO payload FROM prisma_private.profile_providers WHERE profile_id=actor;
 payload:=coalesce(payload,'{}'::jsonb);
 FOR entry IN SELECT * FROM jsonb_each(changes) LOOP
   IF entry.key !~ '^([a-fA-F0-9-]{36}|legacy-[0-9]+|luma-[a-z0-9-]+)$' THEN RETURN jsonb_build_object('error','Fuente inválida.'); END IF;
   IF entry.value='null'::jsonb THEN payload:=payload-entry.key; CONTINUE; END IF;
   IF jsonb_typeof(entry.value)<>'object' OR entry.value->>'kind' IS DISTINCT FROM 'stremio' OR entry.value->>'id' IS DISTINCT FROM entry.key OR coalesce(entry.value->>'name','')='' OR length(entry.value->>'name')>80 OR jsonb_typeof(entry.value->'enabled') IS DISTINCT FROM 'boolean' OR coalesce(entry.value->>'priority','') !~ '^(10|[0-9])$' OR coalesce(entry.value->>'url','') !~ '^https://[^/@?#[:space:]]+(/[^[:space:]]*)?/manifest\.json([?][^#[:space:]]*)?$' OR length(entry.value->>'url')>3000 THEN RETURN jsonb_build_object('error','Usa un manifiesto HTTPS válido.'); END IF;
   cleaned:=jsonb_strip_nulls(jsonb_build_object('id',entry.key,'kind','stremio','name',entry.value->>'name','url',entry.value->>'url','enabled',(entry.value->>'enabled')::boolean,'priority',(entry.value->>'priority')::int,'addonPlatform',CASE WHEN entry.value->>'addonPlatform' IN ('stremio','nuvio') THEN entry.value->>'addonPlatform' END,'addonTmdbStreams',CASE WHEN jsonb_typeof(entry.value->'addonTmdbStreams')='boolean' THEN (entry.value->>'addonTmdbStreams')::boolean END));
   payload:=jsonb_set(payload,ARRAY[entry.key],cleaned,true);
 END LOOP;
 IF (SELECT count(*) FROM jsonb_object_keys(payload))>120 OR octet_length(payload::text)>400000 THEN RETURN jsonb_build_object('error','Demasiados complementos configurados.'); END IF;
 IF changes<>'{}'::jsonb THEN INSERT INTO prisma_private.profile_providers(profile_id,encrypted) VALUES(actor,extensions.pgp_sym_encrypt(payload::text,secret_key,'cipher-algo=aes256')) ON CONFLICT(profile_id) DO UPDATE SET encrypted=excluded.encrypted; END IF;
 RETURN jsonb_build_object('providers',payload);
END;$sync$;
REVOKE ALL ON FUNCTION public.luma_provider_sync(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.luma_provider_sync(jsonb) TO anon,authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
