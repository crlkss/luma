create extension if not exists vector with schema extensions;
create schema if not exists luma_recommendation;
revoke all on schema luma_recommendation from public, anon, authenticated;
create table if not exists luma_recommendation.title_vectors (
  title_key text primary key check (title_key ~ '^(movie|tv):[0-9]+$'),
  embedding extensions.vector(128) not null
);
alter table luma_recommendation.title_vectors enable row level security;
create index if not exists title_vectors_cosine
  on luma_recommendation.title_vectors using hnsw (embedding extensions.vector_cosine_ops);
create or replace function public.luma_recommendation_neighbors(query_embedding real[], match_count integer default 100)
returns table(title_key text, similarity double precision)
language sql stable security definer set search_path = pg_catalog, extensions, luma_recommendation
as $$
  select v.title_key, 1 - (v.embedding <=> query_embedding::extensions.vector(128))
  from luma_recommendation.title_vectors v
  where cardinality(query_embedding)=128
  order by v.embedding <=> query_embedding::extensions.vector(128)
  limit least(greatest(match_count,1),300);
$$;
revoke all on function public.luma_recommendation_neighbors(real[],integer) from public;
grant execute on function public.luma_recommendation_neighbors(real[],integer) to anon, authenticated;
