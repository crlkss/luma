-- Run as project owner after the public metadata vector asset is published.
create extension if not exists http with schema extensions;
with payload as (
  select (extensions.http_get('https://raw.githubusercontent.com/crlkss/luma/main/multiverso-local/public/luma-title-vectors.v1.json')).content::jsonb as data
), rows as (
  select row from payload, jsonb_array_elements(data->'rows') as row
  where (data->>'dimensions')::integer = 128
)
insert into luma_recommendation.title_vectors(title_key, embedding)
select row->>0,(row->1)::text::extensions.vector(128)
from rows
where jsonb_array_length(row->1)=128
on conflict (title_key) do update set embedding=excluded.embedding;
select count(*) from luma_recommendation.title_vectors;
