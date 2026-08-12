-- PlantPulse - esquema de base de datos (Supabase / PostgreSQL)
--
-- Cómo aplicarlo: en el dashboard de Supabase, abrir "SQL Editor",
-- pegar este archivo completo y ejecutarlo. Es idempotente: se puede
-- volver a ejecutar sin romper nada.

-- ---------------------------------------------------------------------------
-- Tabla de plantas: una fila por planta/maceta monitorizada.
-- Los umbrales de humedad definen cuándo la app avisa de que hay que regar:
-- por debajo de moisture_min_pct la planta "necesita agua".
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
-- para que la pantalla principal de la app se resuelva con una sola petición.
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
-- (la clave pública que llevan el firmware y la app) puede leer plantas y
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
