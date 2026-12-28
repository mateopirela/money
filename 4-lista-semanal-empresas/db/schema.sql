-- Un solo almacén de documentos. Solo entra el servidor, con la clave service_role.
create table if not exists lse_docs (
  collection text not null,
  id text not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (collection, id)
);
alter table lse_docs enable row level security;
revoke all on lse_docs from anon, authenticated;
-- Los proyectos nuevos de Supabase ya no dan este permiso solos.
grant select, insert, update, delete on lse_docs to service_role;
