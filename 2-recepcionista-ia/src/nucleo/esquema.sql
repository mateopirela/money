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
-- Operador: alarmas sin duplicados, auditoría de escrituras y repesca de tareas fallidas
create table if not exists alertas (
  id text primary key, clave text unique not null,   -- la clave identifica el problema, no la ocasión
  tipo text not null, gravedad text not null default 'aviso' check (gravedad in ('info','aviso','critica')),
  mensaje text not null, detalle jsonb not null default '{}',
  estado text not null default 'abierta' check (estado in ('abierta','reconocida','resuelta')),
  necesita_dueno boolean not null default false,
  veces integer not null default 1, nota text,
  primera timestamptz not null, ultima timestamptz not null, resuelta timestamptz, avisada timestamptz
);
create index if not exists alertas_estado on alertas (estado, gravedad);
create table if not exists auditoria_operador (
  id bigint generated always as identity primary key,
  accion text not null, detalle jsonb not null default '{}', resultado text not null default 'iniciada',
  ip text, creado timestamptz not null
);
alter table tareas_agente add column if not exists reencolados integer not null default 0;
alter table tareas_agente add column if not exists reencolada timestamptz;

-- Web: alta, cobro y panel
alter table clientes add column if not exists alta_token text unique;
alter table clientes add column if not exists stripe_sesion text;
alter table clientes add column if not exists stripe_sesion_url text;
alter table clientes add column if not exists stripe_sesion_expira timestamptz;
alter table clientes add column if not exists stripe_revisado timestamptz;
alter table clientes add column if not exists precio_centimos integer;        -- lo que este cliente aceptó, aunque luego cambie la configuración
alter table clientes add column if not exists instalacion_centimos integer;
alter table clientes add column if not exists instalacion_item text;          -- partida pendiente en Stripe
alter table clientes add column if not exists instalacion_pagada timestamptz;
alter table clientes add column if not exists periodo_desde timestamptz;
alter table clientes add column if not exists periodo_hasta timestamptz;
alter table clientes add column if not exists cancela_el timestamptz;
alter table clientes add column if not exists cancelacion_pedida timestamptz;
alter table clientes add column if not exists impago_desde timestamptz;
alter table clientes add column if not exists borrado timestamptz;
create table if not exists consentimientos (
  id text primary key, cliente_id text not null references clientes(id),
  tipo text not null, texto text not null, ip_hash text, creado timestamptz not null default now()
);
create table if not exists accesos (                 -- enlaces de un solo uso (solo su hash)
  hash text primary key, cliente_id text not null references clientes(id),
  email_nuevo text, expira timestamptz not null, usado timestamptz
);
create table if not exists sesiones (
  hash text primary key, cliente_id text not null references clientes(id),
  expira timestamptz not null, creado timestamptz not null default now()
);
create table if not exists limites (
  clave text primary key, n integer not null default 1, hasta timestamptz not null
);
-- Captación (añadidos)
alter table leads add column if not exists zona_horaria text;
alter table leads add column if not exists sitio jsonb;                       -- ficha pública y texto de su web, de donde salen los hechos
alter table leads add column if not exists variante text;
alter table leads add column if not exists muestra text;
alter table leads add column if not exists intentos integer not null default 0;
alter table leads add column if not exists calificado timestamptz;
alter table envios add column if not exists variante text;
alter table envios add column if not exists mensaje jsonb;                    -- petición exacta reservada: un reintento debe ser idéntico
alter table envios add column if not exists huella text;                      -- hash del texto que aprobó el revisor
alter table envios add column if not exists version integer not null default 1;
alter table envios add column if not exists entregado timestamptz;
alter table envios add column if not exists reservado timestamptz;
create index if not exists envios_proveedor on envios (proveedor_id);
alter table respuestas add column if not exists proveedor_id text unique;
alter table respuestas add column if not exists mensaje_id text;
alter table respuestas add column if not exists reservado timestamptz;
create table if not exists guias (                                            -- versiones que propone editor_seo
  id text primary key, slug text not null, contenido jsonb not null,
  estado text not null check (estado in ('publicada','rechazada')), motivos jsonb not null default '[]',
  creado timestamptz not null default now()
);
create index if not exists guias_slug on guias (slug, creado desc);
-- recepcion
alter table lineas add column if not exists bloqueada_hasta timestamptz;
alter table llamadas add column if not exists revisiones integer not null default 0;
alter table llamadas add column if not exists revisada timestamptz;
create index if not exists eventos_por_llamada on eventos_externos ((payload->>'call_id')) where origen = 'habilidad';
create index if not exists eventos_por_repetir on eventos_externos (creado) where estado <> 'procesado';
