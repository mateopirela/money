-- Única tabla del producto 5. Se ejecuta una vez en Supabase.
create table if not exists public.p5_docs (
  collection text not null,
  id text not null,
  data jsonb not null,
  rev integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (collection, id)
);
create index if not exists p5_docs_created on public.p5_docs (collection, created_at);
create index if not exists p5_docs_status on public.p5_docs (collection, (data->>'status'));
-- Sin políticas: solo entra el servidor con la clave de servicio.
alter table public.p5_docs enable row level security;
revoke all on public.p5_docs from anon, authenticated;
