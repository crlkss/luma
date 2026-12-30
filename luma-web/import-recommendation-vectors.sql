-- Owner-only import of the public catalog. Build a complete replacement beside
-- the live index, verify it, and swap atomically so readers never see a partial catalog.
create extension if not exists http with schema extensions;
create table if not exists luma_recommendation.vector_import (
  ordinal integer primary key,
  title_key text not null unique,
  packed bytea not null check(octet_length(packed)=128)
);
alter table luma_recommendation.vector_import enable row level security;
truncate luma_recommendation.vector_import;
with payload as (
  select (extensions.http_get('https://raw.githubusercontent.com/crlkss/luma/main/multiverso-local/public/luma-title-vectors.v1.json')).content::jsonb as data
)
insert into luma_recommendation.vector_import(ordinal,title_key,packed)
select ordinal::integer,entry->>0,decode(entry->>1,'base64')
from payload,jsonb_array_elements(data->'rows') with ordinality as items(entry,ordinal)
where (data->>'dimensions')::integer=128 and data->>'encoding'='int8-base64';
select count(*) as staged from luma_recommendation.vector_import;

-- Verify the staged count before executing this section.
create table if not exists luma_recommendation.title_vectors_next (
  title_key text primary key check (title_key ~ '^(movie|tv):[0-9]+$'),
  embedding extensions.vector(128) not null
);
alter table luma_recommendation.title_vectors_next enable row level security;
insert into luma_recommendation.title_vectors_next(title_key,embedding)
select item.title_key,array(
  select (case when byte>=128 then byte-256 else byte end)::real
  from generate_series(0,127) as byte_position(i)
  cross join lateral (select get_byte(item.packed,i) as byte) as signed
  order by i
)::extensions.vector(128)
from luma_recommendation.vector_import item
on conflict(title_key) do update set embedding=excluded.embedding;
create index if not exists title_vectors_next_cosine
  on luma_recommendation.title_vectors_next using hnsw (embedding extensions.vector_cosine_ops);
select count(*) as prepared from luma_recommendation.title_vectors_next;

-- Keep the original table during the verified swap.
begin;
do $$
begin
  if (select count(*) from luma_recommendation.title_vectors_next) <> 20692 then
    raise exception 'Incomplete vector catalog';
  end if;
end $$;
alter table luma_recommendation.title_vectors rename to title_vectors_previous_1050;
alter table luma_recommendation.title_vectors_next rename to title_vectors;
create or replace function public.luma_recommendation_neighbors(query_embedding real[],match_count integer default 100)
returns table(title_key text,similarity double precision)
language sql stable security definer set search_path=pg_catalog,extensions,luma_recommendation
as $$
 select v.title_key,1-(v.embedding <=> query_embedding::extensions.vector(128))
 from luma_recommendation.title_vectors v where cardinality(query_embedding)=128
 order by v.embedding <=> query_embedding::extensions.vector(128)
 limit least(greatest(match_count,1),300);
$$;
commit;
select count(*) as active from luma_recommendation.title_vectors;

-- The owner can clear staging after verifying the active RPC.
truncate luma_recommendation.vector_import;
