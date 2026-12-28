-- Esquema completo. Se puede ejecutar muchas veces sin daño.
create table if not exists ajustes (
  clave text primary key, valor jsonb not null, actualizado timestamptz not null default now()
);
create table if not exists clientes (
  id text primary key,
  estado text not null default 'pendiente_pago'
    check (estado in ('pendiente_pago','prueba','activo','pausado','cancelado')),
  nombre_negocio text not null,
  contacto_nombre text,
  email text not null,
  telefono_negocio text,
  telefono_dueno text,
  zona_horaria text not null default 'America/New_York',
  perfil jsonb not null default '{}',
  stripe_cliente text, stripe_suscripcion text unique,
  prueba_hasta timestamptz,
  acceso_hash text,
  lead_id text,
  creado timestamptz not null default now(),
  actualizado timestamptz not null default now()
);
create table if not exists lineas (
  id text primary key,
  cliente_id text unique references clientes(id),   -- null = línea de demostración
  tipo text not null default 'cliente' check (tipo in ('cliente','demo')),
  agente_id text unique, numero_id text unique, numero text,
  renueva_el timestamptz,
  desvio_verificado timestamptz,
  estado text not null default 'creando' check (estado in ('creando','activa','liberada','error')),
  detalle jsonb not null default '{}',
  creado timestamptz not null default now()
);
create unique index if not exists una_linea_demo on lineas (tipo) where tipo = 'demo' and estado <> 'liberada';
create table if not exists llamadas (
  id text primary key,                               -- call_id de AgentLine
  linea_id text not null references lineas(id),
  cliente_id text references clientes(id),
  de text, inicio timestamptz, fin timestamptz, duracion_s integer,
  estado text not null default 'en_curso',
  transcripcion jsonb, resultado text, resumen text, auditoria jsonb,
  creado timestamptz not null default now()
);
create index if not exists llamadas_cliente on llamadas (cliente_id, creado desc);
create table if not exists citas (
  id text primary key,
  cliente_id text not null references clientes(id), llamada_id text,
  nombre text not null, telefono text not null, direccion text, servicio text, notas text,
  inicio timestamptz not null, fin timestamptz not null,
  estado text not null default 'solicitada' check (estado in ('solicitada','confirmada','cancelada')),
  creado timestamptz not null default now()
);
create index if not exists citas_cliente on citas (cliente_id, inicio);
create table if not exists recados (
  id text primary key,
  cliente_id text not null references clientes(id), llamada_id text,
  urgente boolean not null default false,
  nombre text, telefono text, direccion text, motivo text not null,
  atendido boolean not null default false,
  creado timestamptz not null default now()
);
-- Bandeja de salida de avisos (SMS y correo transaccional). clave evita duplicados.
create table if not exists avisos (
  id text primary key, clave text unique not null,
  canal text not null check (canal in ('sms','email')),
  cliente_id text, linea_id text, para text not null, asunto text, texto text not null, html text,
  urgente boolean not null default false,
  estado text not null default 'pendiente' check (estado in ('pendiente','enviando','enviado','simulado','fallido')),
  intentos integer not null default 0, proximo timestamptz not null default now(),
  proveedor_id text, error text,
  creado timestamptz not null default now(), enviado timestamptz
);
create table if not exists eventos_externos (
  id text primary key,                               -- "<origen>:<id del evento>"
  origen text not null, tipo text, payload jsonb not null,
  estado text not null default 'recibido' check (estado in ('recibido','procesado','error')),
  intentos integer not null default 0, error text,
  creado timestamptz not null default now(), procesado timestamptz
);
create table if not exists gasto (
  id bigint generated always as identity primary key,
  proveedor text not null,                           -- 'treg' | 'claude'
  concepto text not null, cliente_id text, micro_usd bigint not null default 0,
  referencia text, creado timestamptz not null default now()
);
create index if not exists gasto_dia on gasto (proveedor, creado);
-- Trabajo que necesita criterio. Lo resuelve la API de Claude o un agente operador externo.
create table if not exists tareas_agente (
  id text primary key, clave text unique not null,
  rol text not null, entrada jsonb not null,
  estado text not null default 'pendiente' check (estado in ('pendiente','en_curso','hecha','fallida')),
  prioridad integer not null default 5,
  resultado jsonb, hecha_por text, intentos integer not null default 0, error text,
  reservada_hasta timestamptz,
  creado timestamptz not null default now(), terminado timestamptz
);
create index if not exists tareas_pendientes on tareas_agente (estado, prioridad, creado);
create table if not exists rutinas (
  nombre text primary key, ultima timestamptz, ultima_ok timestamptz,
  bloqueada_hasta timestamptz, error text, fallos_seguidos integer not null default 0
);
-- Captación
create table if not exists leads (
  id text primary key, clave text unique not null,   -- dominio, o nombre+estado normalizado
  empresa text not null, dominio text, telefono text, ciudad text, estado_us text,
  oficio text, senal jsonb not null default '{}', senal_fecha timestamptz,
  puntuacion integer not null default 0, motivo_descarte text,
  estado text not null default 'nuevo' check (estado in
    ('nuevo','descartado','calificado','con_contacto','en_secuencia','respondio','interesado','cliente','perdido','baja')),
  contacto_nombre text, contacto_cargo text, email text, email_veredicto text, email_verificado timestamptz,
  codigo_demo text unique, token text unique, perfil_demo jsonb,
  proxima_accion timestamptz,
  creado timestamptz not null default now(), actualizado timestamptz not null default now()
);
create table if not exists envios (
  id text primary key, lead_id text not null references leads(id),
  paso integer not null, asunto text not null, cuerpo text not null,
  estado text not null default 'borrador' check (estado in
    ('borrador','aprobado','rechazado','enviando','enviado','simulado','rebotado','queja','fallido')),
  revision jsonb, proveedor_id text, error text,
  creado timestamptz not null default now(), enviado timestamptz,
  unique (lead_id, paso)
);
create table if not exists respuestas (
  id text primary key, lead_id text references leads(id), cliente_id text references clientes(id),
  de text not null, asunto text, texto text, clasificacion text, contestacion text,
  estado text not null default 'nueva' check (estado in ('nueva','contestada','cerrada','escalada')),
  creado timestamptz not null default now()
);
create table if not exists supresion (
  valor text primary key,                            -- email, dominio o teléfono normalizado
  motivo text not null, creado timestamptz not null default now()
);
create table if not exists visitas (
  id bigint generated always as identity primary key,
  tipo text not null, lead_id text, detalle jsonb not null default '{}', creado timestamptz not null default now()
);
