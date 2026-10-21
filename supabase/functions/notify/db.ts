// Acceso a la base de datos por la API REST de Supabase (PostgREST). Sin SDK:
// son cinco peticiones HTTP y así el proyecto no arrastra dependencias.
//
// Se usa la service role key, que salta RLS. Por eso esta función nunca debe
// quedar expuesta sin el token compartido que comprueba index.ts.

import type { AlertKind, NewAlert, OpenAlert, PlantStatus } from "./logic.ts";

export interface DbConfig {
  url: string;
  serviceRoleKey: string;
}

const DB_TIMEOUT_MS = 15_000;

interface RequestOptions {
  method: "GET" | "POST" | "PATCH";
  headers?: Record<string, string>;
  body?: string;
}

async function request(
  config: DbConfig,
  path: string,
  options: RequestOptions,
): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DB_TIMEOUT_MS);

  try {
    const response = await fetch(`${config.url}/rest/v1/${path}`, {
      method: options.method,
      headers: {
        "apikey": config.serviceRoleKey,
        "Authorization": `Bearer ${config.serviceRoleKey}`,
        "Content-Type": "application/json",
        ...options.headers,
      },
      body: options.body,
      signal: controller.signal,
    });

    const body = await response.text();
    if (!response.ok) {
      throw new Error(
        `PostgREST ${options.method} ${path} → ${response.status}: ${
          body.slice(0, 500)
        }`,
      );
    }
    return body;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error(`PostgREST no respondió en ${DB_TIMEOUT_MS} ms (${path})`);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * PostgREST serializa `numeric` como número JSON, pero según la versión puede
 * devolverlo entrecomillado. Se normaliza aquí para que la lógica solo vea
 * `number | null` y no tenga que desconfiar de sus entradas.
 */
function toNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = typeof value === "number" ? value : Number(value);
  if (Number.isNaN(parsed)) {
    throw new Error(`Se esperaba un número y llegó ${JSON.stringify(value)}`);
  }
  return parsed;
}

function requireNumber(value: unknown, field: string): number {
  const parsed = toNumber(value);
  if (parsed === null) throw new Error(`El campo ${field} no puede ser nulo`);
  return parsed;
}

function toText(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function toAlerts(body: string): OpenAlert[] {
  const rows = JSON.parse(body) as Record<string, unknown>[];
  return rows.map((row) => ({
    id: requireNumber(row.id, "id"),
    plant_id: String(row.plant_id),
    kind: row.kind as AlertKind,
  }));
}

export async function fetchPlantStatuses(
  config: DbConfig,
): Promise<PlantStatus[]> {
  const body = await request(config, "plant_status?select=*", { method: "GET" });
  const rows = JSON.parse(body) as Record<string, unknown>[];

  return rows.map((row) => ({
    plant_id: String(row.plant_id),
    name: String(row.name),
    species: toText(row.species),
    location: toText(row.location),
    alerts_enabled: row.alerts_enabled === true,
    moisture_min_pct: requireNumber(row.moisture_min_pct, "moisture_min_pct"),
    moisture_recovery_pct: requireNumber(
      row.moisture_recovery_pct,
      "moisture_recovery_pct",
    ),
    temp_min_c: toNumber(row.temp_min_c),
    temp_max_c: toNumber(row.temp_max_c),
    light_lux_min_24h: toNumber(row.light_lux_min_24h),
    offline_after_minutes: requireNumber(
      row.offline_after_minutes,
      "offline_after_minutes",
    ),
    soil_moisture_pct: toNumber(row.soil_moisture_pct),
    air_temp_c: toNumber(row.air_temp_c),
    air_humidity_pct: toNumber(row.air_humidity_pct),
    light_lux: toNumber(row.light_lux),
    light_lux_max_24h: toNumber(row.light_lux_max_24h),
    last_reading_at: toText(row.last_reading_at),
    minutes_since_reading: toNumber(row.minutes_since_reading),
    battery_low_v: toNumber(row.battery_low_v),
    battery_v: toNumber(row.battery_v),
    moisture_dry_minutes: toNumber(row.moisture_dry_minutes),
    minutes_dry: toNumber(row.minutes_dry),
  }));
}

/** Avisos abiertos, para no volver a abrir lo que ya está abierto. */
export async function fetchOpenAlerts(config: DbConfig): Promise<OpenAlert[]> {
  const body = await request(
    config,
    "alerts?select=id,plant_id,kind&resolved_at=is.null",
    { method: "GET" },
  );
  return toAlerts(body);
}

/**
 * Avisos abiertos que aún no se han conseguido enviar. Incluye los recién
 * insertados y los que quedaron a medias porque Telegram falló en un ciclo
 * anterior: por eso el reintento sale gratis, sin cola ni estado aparte.
 */
export async function fetchPendingAlerts(
  config: DbConfig,
): Promise<OpenAlert[]> {
  const body = await request(
    config,
    "alerts?select=id,plant_id,kind&resolved_at=is.null&notified_at=is.null&order=opened_at.asc",
    { method: "GET" },
  );
  return toAlerts(body);
}

/**
 * Inserta los avisos nuevos. Si otro ciclo se adelantó, el índice único
 * parcial `alerts_open_unique_idx` rechazaría el duplicado: se pide
 * `resolution=ignore-duplicates` para que eso no tumbe la ejecución entera.
 */
export async function insertAlerts(
  config: DbConfig,
  alerts: NewAlert[],
): Promise<void> {
  if (alerts.length === 0) return;

  await request(config, "alerts", {
    method: "POST",
    headers: { "Prefer": "return=minimal,resolution=ignore-duplicates" },
    body: JSON.stringify(alerts),
  });
}

export async function resolveAlerts(
  config: DbConfig,
  ids: number[],
): Promise<void> {
  if (ids.length === 0) return;

  await request(config, `alerts?id=in.(${ids.join(",")})`, {
    method: "PATCH",
    headers: { "Prefer": "return=minimal" },
    body: JSON.stringify({ resolved_at: new Date().toISOString() }),
  });
}

export async function markNotified(
  config: DbConfig,
  id: number,
): Promise<void> {
  await request(config, `alerts?id=eq.${id}`, {
    method: "PATCH",
    headers: { "Prefer": "return=minimal" },
    body: JSON.stringify({ notified_at: new Date().toISOString() }),
  });
}
