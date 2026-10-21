-- PlantPulse - esquema de base de datos (Supabase / PostgreSQL)
--
-- Cómo aplicarlo: en el dashboard de Supabase, abrir "SQL Editor",
-- pegar este archivo completo y ejecutarlo. Es idempotente: se puede
-- volver a ejecutar sin romper nada.

-- ---------------------------------------------------------------------------
-- Tabla de plantas: una fila por planta/maceta monitorizada.
-- Los umbrales de humedad definen cuándo hay que regar: por debajo de
-- moisture_min_pct la planta "necesita agua". El resto de umbrales de aviso
-- se añaden más abajo, en la sección de notificaciones.
-- ---------------------------------------------------------------------------
create table if not exists public.plants (
    id                uuid primary key default gen_random_uuid(),
    name              text not null,
    species           text,
    location          text,
    moisture_min_pct  numeric not null default 30 check (moisture_min_pct between 0 and 100),
    moisture_max_pct  numeric not null default 70 check (moisture_max_pct between 0 and 100),
    created_at        timestamptz not null default now(),
    check (moisture_min_pct < moisture_max_pct)
);

-- ---------------------------------------------------------------------------
-- Tabla de lecturas: una fila por medición de un nodo de sensores.
-- Solo la humedad del suelo es obligatoria; el resto de sensores son
-- opcionales y el firmware envía null si uno falla o no está montado.
-- ---------------------------------------------------------------------------
create table if not exists public.readings (
    id                 bigint generated always as identity primary key,
    plant_id           uuid not null references public.plants (id) on delete cascade,
    soil_moisture_pct  numeric not null check (soil_moisture_pct between 0 and 100),
    soil_moisture_raw  integer not null,
    air_temp_c         numeric,
    air_humidity_pct   numeric check (air_humidity_pct is null or air_humidity_pct between 0 and 100),
    light_lux          numeric check (light_lux is null or light_lux >= 0),
    created_at         timestamptz not null default now()
);

-- La consulta dominante de la app es "últimas lecturas de esta planta".
create index if not exists readings_plant_created_idx
    on public.readings (plant_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Vista de conveniencia: la última lectura de cada planta con sus umbrales,
-- para que cualquier cliente resuelva "¿cómo están mis plantas?" con una
-- sola petición.
-- ---------------------------------------------------------------------------
create or replace view public.latest_readings as
select distinct on (r.plant_id)
    r.plant_id,
    p.name,
    p.species,
    p.location,
    p.moisture_min_pct,
    p.moisture_max_pct,
    r.soil_moisture_pct,
    r.air_temp_c,
    r.air_humidity_pct,
    r.light_lux,
    r.created_at,
    (r.soil_moisture_pct < p.moisture_min_pct) as needs_water
from public.readings r
join public.plants p on p.id = r.plant_id
order by r.plant_id, r.created_at desc;

-- ---------------------------------------------------------------------------
-- Seguridad (RLS). Proyecto personal de un solo usuario: el rol `anon`
-- (la clave pública que lleva el firmware) puede leer plantas y
-- lecturas e insertar lecturas nuevas, y nada más. Las plantas se dan de
-- alta desde el SQL Editor o el Table Editor del dashboard, que usan el
-- rol de servicio y no pasan por estas políticas.
-- ---------------------------------------------------------------------------
alter table public.plants   enable row level security;
alter table public.readings enable row level security;

drop policy if exists "anon can read plants" on public.plants;
create policy "anon can read plants"
    on public.plants for select
    to anon
    using (true);

drop policy if exists "anon can read readings" on public.readings;
create policy "anon can read readings"
    on public.readings for select
    to anon
    using (true);

drop policy if exists "anon can insert readings" on public.readings;
create policy "anon can insert readings"
    on public.readings for insert
    to anon
    with check (true);

-- ---------------------------------------------------------------------------
-- Configuración de avisos por planta.
--
-- Va en un bloque `alter table` aparte del `create table` de arriba a
-- propósito: `create table if not exists` no añade columnas a una tabla que
-- ya existe, así que esto es lo que hace que una base de datos ya desplegada
-- (con lecturas dentro) se actualice al volver a ejecutar el archivo.
--
-- Cada umbral es opcional (null = ese aviso queda desactivado para la
-- planta), salvo los de humedad, que ya existían.
-- ---------------------------------------------------------------------------
alter table public.plants
    add column if not exists alerts_enabled           boolean not null default true,
    add column if not exists moisture_hysteresis_pct  numeric not null default 5
        check (moisture_hysteresis_pct >= 0),
    add column if not exists temp_min_c               numeric,
    add column if not exists temp_max_c               numeric,
    add column if not exists light_lux_min_24h        numeric
        check (light_lux_min_24h is null or light_lux_min_24h >= 0),
    add column if not exists offline_after_minutes    integer not null default 180
        check (offline_after_minutes > 0);

-- ---------------------------------------------------------------------------
-- Tipos de aviso. Se amplía con `alter type ... add value` si hiciera falta.
-- ---------------------------------------------------------------------------
do $$
begin
    if not exists (select 1 from pg_type where typname = 'alert_kind') then
        create type public.alert_kind as enum (
            'needs_water',   -- la humedad del suelo bajó del umbral de la planta
            'node_offline',  -- el nodo lleva demasiado tiempo sin publicar
            'temp_low',      -- temperatura del aire por debajo del mínimo
            'temp_high',     -- temperatura del aire por encima del máximo
            'low_light'      -- el pico de luz de las últimas 24 h no llegó al mínimo
        );
    end if;
end
$$;

-- Valores añadidos después de crear el tipo: `add value if not exists` es lo
-- que los incorpora a una base de datos ya desplegada.
alter type public.alert_kind add value if not exists
    'low_battery';   -- la batería del nodo bajó del umbral de la planta

-- ---------------------------------------------------------------------------
-- Nodos a batería (docs/05-nodos-a-bateria.md).
--
-- battery_v es nulo en los nodos enchufados: el firmware ni siquiera envía el
-- campo si no mide batería. battery_low_v es el umbral del aviso por planta;
-- nulo = aviso desactivado, porque depende de la química de la celda (una
-- LiPo a 3,5 V va justa, una LiFePO4 a 3,5 V está recién cargada).
-- ---------------------------------------------------------------------------
alter table public.readings
    add column if not exists battery_v numeric
        check (battery_v is null or battery_v between 0 and 10);

alter table public.plants
    add column if not exists battery_low_v numeric
        check (battery_low_v is null or battery_low_v > 0);

-- ---------------------------------------------------------------------------
-- Plantas de riego espaciado (sansevieria, suculentas, cactus).
--
-- A estas no hay que regarlas cuando el sustrato se seca, sino cuando lleva
-- un tiempo seco. moisture_dry_minutes es cuánto tiene que seguir la humedad
-- por debajo de moisture_min_pct antes de abrir el aviso de riego; nulo = se
-- avisa en cuanto baja, que es lo que quiere el resto de plantas.
-- ---------------------------------------------------------------------------
alter table public.plants
    add column if not exists moisture_dry_minutes integer
        check (moisture_dry_minutes is null or moisture_dry_minutes > 0);

-- ---------------------------------------------------------------------------
-- Avisos abiertos y su historial. Un aviso se abre cuando se cumple su
-- condición y se cierra (resolved_at) cuando deja de cumplirse con margen de
-- histéresis, para no avisar en cada ciclo mientras el problema sigue ahí.
--
-- notified_at separa "abierto" de "ya avisado": si Telegram falla, la fila se
-- queda con notified_at nulo y el siguiente ciclo la reintenta sola.
-- ---------------------------------------------------------------------------
create table if not exists public.alerts (
    id           bigint generated always as identity primary key,
    plant_id     uuid not null references public.plants (id) on delete cascade,
    kind         public.alert_kind not null,
    detail       jsonb not null default '{}'::jsonb,
    opened_at    timestamptz not null default now(),
    notified_at  timestamptz,
    resolved_at  timestamptz
);

-- Como mucho un aviso abierto por planta y tipo: es lo que evita duplicados.
create unique index if not exists alerts_open_unique_idx
    on public.alerts (plant_id, kind)
    where resolved_at is null;

create index if not exists alerts_pending_idx
    on public.alerts (notified_at)
    where notified_at is null and resolved_at is null;

-- ---------------------------------------------------------------------------
-- Vista que consume el notificador: una fila por planta con su última lectura,
-- lo que ha llovido desde entonces y sus umbrales ya resueltos. La idea es que
-- la función de notificación se resuelva con una sola petición y no tenga que
-- saber nada de SQL.
--
-- `light_lux_max_24h` es el pico de luz del último día: se compara contra el
-- mínimo diario en vez de contra la lectura puntual porque de noche cualquier
-- planta marca 0 lux y no por eso le falta luz.
--
-- Las columnas nuevas van siempre al final del select: `create or replace view`
-- solo admite añadir columnas detrás de las que ya existen.
-- ---------------------------------------------------------------------------
create or replace view public.plant_status as
with latest as (
    select distinct on (plant_id)
        plant_id,
        soil_moisture_pct,
        air_temp_c,
        air_humidity_pct,
        light_lux,
        battery_v,
        created_at
    from public.readings
    order by plant_id, created_at desc
),
light_window as (
    select plant_id, max(light_lux) as light_lux_max_24h
    from public.readings
    where created_at > now() - interval '24 hours'
      and light_lux is not null
    group by plant_id
),
-- Inicio de la racha seca actual: la primera lectura bajo el mínimo desde la
-- última vez que la humedad llegó al nivel de recuperación. Se corta con la
-- recuperación y no con el mínimo para que el ruido del sensor rozando el
-- umbral (0 % → 1 % → 0 %) no reinicie la cuenta: solo la reinicia un riego.
dry_streak as (
    select r.plant_id, min(r.created_at) as dry_since
    from public.readings r
    join public.plants p on p.id = r.plant_id
    where r.soil_moisture_pct < p.moisture_min_pct
      and r.created_at > coalesce(
          (select max(w.created_at)
           from public.readings w
           where w.plant_id = r.plant_id
             and w.soil_moisture_pct >= p.moisture_min_pct + p.moisture_hysteresis_pct),
          '-infinity'::timestamptz)
    group by r.plant_id
)
select
    p.id                                              as plant_id,
    p.name,
    p.species,
    p.location,
    p.alerts_enabled,
    p.moisture_min_pct,
    (p.moisture_min_pct + p.moisture_hysteresis_pct)  as moisture_recovery_pct,
    p.temp_min_c,
    p.temp_max_c,
    p.light_lux_min_24h,
    p.offline_after_minutes,
    l.soil_moisture_pct,
    l.air_temp_c,
    l.air_humidity_pct,
    l.light_lux,
    w.light_lux_max_24h,
    l.created_at                                      as last_reading_at,
    case
        when l.created_at is null then null
        else extract(epoch from (now() - l.created_at)) / 60.0
    end                                               as minutes_since_reading,
    p.battery_low_v,
    l.battery_v,
    p.moisture_dry_minutes,
    -- Nulo si la última lectura no está bajo el mínimo: una racha que ya
    -- terminó no significa nada para el aviso.
    case
        when l.soil_moisture_pct < p.moisture_min_pct
        then extract(epoch from (now() - d.dry_since)) / 60.0
    end                                               as minutes_dry
from public.plants p
left join latest l       on l.plant_id = p.id
left join light_window w on w.plant_id = p.id
left join dry_streak d   on d.plant_id = p.id;

-- ---------------------------------------------------------------------------
-- RLS de los avisos: `anon` no pinta nada aquí. El notificador se autentica
-- con la service role key, que salta RLS por diseño. Se activa igualmente
-- para que la tabla quede cerrada por defecto y no se cuele por PostgREST.
-- ---------------------------------------------------------------------------
alter table public.alerts enable row level security;

-- ---------------------------------------------------------------------------
-- Disparo periódico de la función de notificación (pg_cron + pg_net).
--
-- La URL de la función y el token compartido NO se versionan: se guardan una
-- sola vez en Vault desde el SQL Editor (ver docs/04-notificaciones-telegram.md):
--
--   select vault.create_secret('https://<ref>.supabase.co/functions/v1/notify',
--                              'plantpulse_notify_url');
--   select vault.create_secret('<token largo y aleatorio>',
--                              'plantpulse_notify_token');
-- ---------------------------------------------------------------------------
create extension if not exists pg_cron;
create extension if not exists pg_net;

create or replace function public.invoke_notify(mode text)
returns bigint
language plpgsql
security definer
set search_path = public, vault, extensions
as $$
declare
    notify_url   text;
    notify_token text;
    request_id   bigint;
begin
    select decrypted_secret into notify_url
    from vault.decrypted_secrets where name = 'plantpulse_notify_url';

    select decrypted_secret into notify_token
    from vault.decrypted_secrets where name = 'plantpulse_notify_token';

    -- Sin secretos configurados no se puede avisar: se falla ruidosamente en
    -- los logs de cron en vez de quedarse callado cada 15 minutos.
    if notify_url is null or notify_token is null then
        raise exception
            'Faltan los secretos plantpulse_notify_url / plantpulse_notify_token en Vault';
    end if;

    select net.http_post(
        url     := notify_url,
        headers := jsonb_build_object(
            'Content-Type',          'application/json',
            'x-plantpulse-token',    notify_token
        ),
        body    := jsonb_build_object('mode', mode),
        timeout_milliseconds := 20000
    ) into request_id;

    return request_id;
end;
$$;

-- Los avisos se revisan cada 15 min: el nodo publica cada 30, así que como
-- mucho se tarda media hora larga en detectar que una planta tiene sed.
select cron.unschedule('plantpulse-check')
where exists (select 1 from cron.job where jobname = 'plantpulse-check');

select cron.schedule(
    'plantpulse-check',
    '*/15 * * * *',
    $cron$select public.invoke_notify('check')$cron$
);

-- Resumen diario. OJO: pg_cron programa en UTC, así que 07:00 UTC son las
-- 09:00 en España en horario de verano y las 08:00 en invierno. Si prefieres
-- una hora local clavada todo el año, ajusta el cron dos veces al año.
select cron.unschedule('plantpulse-daily')
where exists (select 1 from cron.job where jobname = 'plantpulse-daily');

select cron.schedule(
    'plantpulse-daily',
    '0 7 * * *',
    $cron$select public.invoke_notify('daily')$cron$
);
