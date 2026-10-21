// Lógica pura del notificador: decide qué avisos se abren y cuáles se cierran,
// y compone los mensajes de Telegram. No hace E/S ni importa nada, así que se
// puede probar entera sin base de datos ni red (ver logic_test.ts).

export type AlertKind =
  | "needs_water"
  | "node_offline"
  | "temp_low"
  | "temp_high"
  | "low_light"
  | "low_battery";

/** Una fila de la vista `public.plant_status`. */
export interface PlantStatus {
  plant_id: string;
  name: string;
  species: string | null;
  location: string | null;
  alerts_enabled: boolean;
  moisture_min_pct: number;
  moisture_recovery_pct: number;
  temp_min_c: number | null;
  temp_max_c: number | null;
  light_lux_min_24h: number | null;
  offline_after_minutes: number;
  soil_moisture_pct: number | null;
  air_temp_c: number | null;
  air_humidity_pct: number | null;
  light_lux: number | null;
  light_lux_max_24h: number | null;
  last_reading_at: string | null;
  minutes_since_reading: number | null;
  battery_low_v: number | null;
  battery_v: number | null;
  moisture_dry_minutes: number | null;
  minutes_dry: number | null;
}

export type AlertDetail = Record<string, number | string | null>;

export interface OpenAlert {
  id: number;
  plant_id: string;
  kind: AlertKind;
}

export interface NewAlert {
  plant_id: string;
  kind: AlertKind;
  detail: AlertDetail;
}

export interface AlertPlan {
  toOpen: NewAlert[];
  toResolveIds: number[];
}

// Márgenes de histéresis: un aviso no se cierra en cuanto el valor roza el
// umbral, sino cuando lo supera con holgura. Sin esto, una planta oscilando
// alrededor del umbral generaría un mensaje sí y otro también.
export const TEMP_HYSTERESIS_C = 1;
export const LOW_LIGHT_RECOVERY_FACTOR = 1.1;
// La tensión de una celda en reposo rebota unas décimas tras el esfuerzo de
// la radio: sin margen, una batería justo en el umbral abriría y cerraría el
// aviso ciclo tras ciclo. 0,2 V por encima solo se alcanza recargando.
export const BATTERY_HYSTERESIS_V = 0.2;

// Los avisos que dependen de un sensor se congelan mientras el nodo está
// caído: su última lectura es vieja y no dice nada del estado actual.
const SENSOR_KINDS: AlertKind[] = [
  "needs_water",
  "temp_low",
  "temp_high",
  "low_light",
  "low_battery",
];

type Verdict =
  | { state: "open"; detail: AlertDetail }
  | { state: "resolve" }
  | { state: "hold" };

/**
 * Compara el estado actual de cada planta con los avisos ya abiertos y
 * devuelve qué hay que abrir y qué hay que cerrar. Función pura: no muta
 * nada de lo que recibe.
 */
export function evaluateAlerts(
  statuses: PlantStatus[],
  openAlerts: OpenAlert[],
): AlertPlan {
  const toOpen: NewAlert[] = [];
  const toResolveIds: number[] = [];

  for (const status of statuses) {
    const openByKind = new Map<AlertKind, OpenAlert>();
    for (const alert of openAlerts) {
      if (alert.plant_id === status.plant_id) {
        openByKind.set(alert.kind, alert);
      }
    }

    // Planta silenciada: se cierra lo que tuviera abierto y no se abre nada.
    if (!status.alerts_enabled) {
      for (const alert of openByKind.values()) {
        toResolveIds.push(alert.id);
      }
      continue;
    }

    const offline = isOffline(status);
    const verdicts: Array<[AlertKind, Verdict]> = [
      ["node_offline", judgeOffline(status, offline)],
      ["needs_water", judgeNeedsWater(status)],
      ["temp_low", judgeTempLow(status)],
      ["temp_high", judgeTempHigh(status)],
      ["low_light", judgeLowLight(status)],
      ["low_battery", judgeLowBattery(status)],
    ];

    for (const [kind, rawVerdict] of verdicts) {
      const verdict = offline && SENSOR_KINDS.includes(kind)
        ? { state: "hold" as const }
        : rawVerdict;
      const already = openByKind.get(kind);

      if (verdict.state === "open" && already === undefined) {
        toOpen.push({ plant_id: status.plant_id, kind, detail: verdict.detail });
      } else if (verdict.state === "resolve" && already !== undefined) {
        toResolveIds.push(already.id);
      }
    }
  }

  return { toOpen, toResolveIds };
}

function isOffline(status: PlantStatus): boolean {
  // Sin lecturas nunca: el nodo tampoco está publicando.
  if (status.minutes_since_reading === null) return true;
  return status.minutes_since_reading > status.offline_after_minutes;
}

function judgeOffline(status: PlantStatus, offline: boolean): Verdict {
  if (!offline) return { state: "resolve" };
  return {
    state: "open",
    detail: {
      minutes_since_reading: status.minutes_since_reading,
      offline_after_minutes: status.offline_after_minutes,
      last_reading_at: status.last_reading_at,
    },
  };
}

/**
 * Si una planta bajo el mínimo ya ha estado seca el tiempo que pide antes de
 * regarla. Las plantas sin `moisture_dry_minutes` lo cumplen siempre; para el
 * resto, una racha sin calcular (sin lecturas bajo el mínimo) cuenta como que
 * todavía no.
 */
export function dryLongEnough(status: PlantStatus): boolean {
  const required = status.moisture_dry_minutes;
  if (required === null) return true;
  return status.minutes_dry !== null && status.minutes_dry >= required;
}

function judgeNeedsWater(status: PlantStatus): Verdict {
  const moisture = status.soil_moisture_pct;
  if (moisture === null) return { state: "hold" };
  if (moisture < status.moisture_min_pct) {
    // Seca pero aún dentro de su margen: ni se abre ni se cierra nada.
    if (!dryLongEnough(status)) return { state: "hold" };
    const detail: AlertDetail = {
      soil_moisture_pct: moisture,
      moisture_min_pct: status.moisture_min_pct,
    };
    if (status.moisture_dry_minutes !== null) {
      detail.minutes_dry = status.minutes_dry;
      detail.moisture_dry_minutes = status.moisture_dry_minutes;
    }
    return { state: "open", detail };
  }
  if (moisture >= status.moisture_recovery_pct) return { state: "resolve" };
  return { state: "hold" };
}

function judgeTempLow(status: PlantStatus): Verdict {
  const limit = status.temp_min_c;
  if (limit === null) return { state: "resolve" }; // umbral desactivado
  const temp = status.air_temp_c;
  if (temp === null) return { state: "hold" }; // nodo sin DHT22
  if (temp < limit) {
    return { state: "open", detail: { air_temp_c: temp, temp_min_c: limit } };
  }
  if (temp >= limit + TEMP_HYSTERESIS_C) return { state: "resolve" };
  return { state: "hold" };
}

function judgeTempHigh(status: PlantStatus): Verdict {
  const limit = status.temp_max_c;
  if (limit === null) return { state: "resolve" };
  const temp = status.air_temp_c;
  if (temp === null) return { state: "hold" };
  if (temp > limit) {
    return { state: "open", detail: { air_temp_c: temp, temp_max_c: limit } };
  }
  if (temp <= limit - TEMP_HYSTERESIS_C) return { state: "resolve" };
  return { state: "hold" };
}

function judgeLowLight(status: PlantStatus): Verdict {
  const limit = status.light_lux_min_24h;
  if (limit === null) return { state: "resolve" };
  const peak = status.light_lux_max_24h;
  if (peak === null) return { state: "hold" }; // nodo sin BH1750 o sin datos aún
  if (peak < limit) {
    return {
      state: "open",
      detail: { light_lux_max_24h: peak, light_lux_min_24h: limit },
    };
  }
  if (peak >= limit * LOW_LIGHT_RECOVERY_FACTOR) return { state: "resolve" };
  return { state: "hold" };
}

function judgeLowBattery(status: PlantStatus): Verdict {
  const limit = status.battery_low_v;
  if (limit === null) return { state: "resolve" };
  const voltage = status.battery_v;
  if (voltage === null) return { state: "hold" }; // nodo enchufado o sin medida
  if (voltage < limit) {
    return {
      state: "open",
      detail: { battery_v: voltage, battery_low_v: limit },
    };
  }
  if (voltage >= limit + BATTERY_HYSTERESIS_V) return { state: "resolve" };
  return { state: "hold" };
}
