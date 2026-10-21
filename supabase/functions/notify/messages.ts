// Composición de los mensajes de Telegram. Igual que logic.ts, es código puro:
// entra un estado y sale una cadena, sin red de por medio.
//
// Los mensajes van en `parse_mode: HTML` porque es el modo de Telegram que
// menos caracteres obliga a escapar (solo `&`, `<` y `>`), frente a MarkdownV2
// que exige escapar hasta los puntos y los guiones.

import { dryLongEnough } from "./logic.ts";
import type { AlertKind, PlantStatus } from "./logic.ts";

const EMOJI_BY_KIND: Record<AlertKind, string> = {
  needs_water: "💧",
  node_offline: "📡",
  temp_low: "🥶",
  temp_high: "🥵",
  low_light: "🌑",
  low_battery: "🪫",
};

const TITLE_BY_KIND: Record<AlertKind, string> = {
  needs_water: "Necesita agua",
  node_offline: "El nodo no publica",
  temp_low: "Frío",
  temp_high: "Calor",
  low_light: "Poca luz",
  low_battery: "Batería baja",
};

/** Escapa lo mínimo que exige el parse_mode HTML de Telegram. */
export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/**
 * Formatea con coma decimal, que es lo que espera leer alguien en español.
 * No se usa toLocaleString para que la salida no dependa de qué datos de
 * internacionalización lleve compilado el runtime.
 */
export function formatNumber(value: number, decimals: number): string {
  return value.toFixed(decimals).replace(".", ",");
}

/** "hace 4 min" / "hace 5 h" / "hace 3 días" / "nunca". */
export function formatAge(minutes: number | null): string {
  if (minutes === null) return "nunca";
  if (minutes < 60) return `hace ${Math.round(minutes)} min`;
  if (minutes < 60 * 48) return `hace ${Math.round(minutes / 60)} h`;
  return `hace ${Math.round(minutes / 1440)} días`;
}

/** "3 h" cuando cuadra en horas justas, "90 min" cuando no. */
export function formatDuration(minutes: number): string {
  if (minutes % 60 === 0) return `${minutes / 60} h`;
  return `${minutes} min`;
}

function header(status: PlantStatus): string {
  const name = `🌱 <b>${escapeHtml(status.name)}</b>`;
  if (status.location === null || status.location.trim() === "") return name;
  return `${name} · ${escapeHtml(status.location)}`;
}

/** Mensaje completo de un aviso recién abierto. */
export function formatAlertMessage(
  status: PlantStatus,
  kind: AlertKind,
): string {
  const lines = [
    header(status),
    "",
    `${EMOJI_BY_KIND[kind]} <b>${TITLE_BY_KIND[kind]}</b>`,
    ...bodyLines(status, kind),
  ];
  return lines.join("\n");
}

function bodyLines(status: PlantStatus, kind: AlertKind): string[] {
  const lastReading = `Última lectura: ${formatAge(status.minutes_since_reading)}`;

  switch (kind) {
    case "needs_water": {
      const moisture = status.soil_moisture_pct ?? 0;
      const lines = [
        `Humedad del suelo: ${formatNumber(moisture, 0)} % ` +
        `(umbral: ${formatNumber(status.moisture_min_pct, 0)} %)`,
      ];
      // En las plantas de riego espaciado el porqué del aviso es el tiempo
      // que lleva seca, no la humedad: a 0 % pueden pasar días sin avisar.
      if (status.moisture_dry_minutes !== null) {
        lines.push(`Seca desde ${formatAge(status.minutes_dry)}`);
      }
      lines.push(lastReading);
      return lines;
    }
    case "node_offline": {
      const limit = formatDuration(status.offline_after_minutes);
      return [`${lastReading} (límite: ${limit})`];
    }
    case "temp_low": {
      const temp = status.air_temp_c ?? 0;
      const limit = status.temp_min_c ?? 0;
      return [
        `Temperatura del aire: ${formatNumber(temp, 1)} °C ` +
        `(mínimo: ${formatNumber(limit, 1)} °C)`,
        lastReading,
      ];
    }
    case "temp_high": {
      const temp = status.air_temp_c ?? 0;
      const limit = status.temp_max_c ?? 0;
      return [
        `Temperatura del aire: ${formatNumber(temp, 1)} °C ` +
        `(máximo: ${formatNumber(limit, 1)} °C)`,
        lastReading,
      ];
    }
    case "low_light": {
      const peak = status.light_lux_max_24h ?? 0;
      const limit = status.light_lux_min_24h ?? 0;
      return [
        `Pico de luz en 24 h: ${formatNumber(peak, 0)} lux ` +
        `(mínimo: ${formatNumber(limit, 0)} lux)`,
      ];
    }
    case "low_battery": {
      const voltage = status.battery_v ?? 0;
      const limit = status.battery_low_v ?? 0;
      return [
        `Batería: ${formatNumber(voltage, 2)} V ` +
        `(umbral: ${formatNumber(limit, 2)} V)`,
        "Cárgala antes de que el nodo deje de publicar.",
      ];
    }
  }
}

/**
 * Resumen diario de todas las plantas. Sirve también de latido: si una mañana
 * no llega, es que el backend o el cron han dejado de funcionar.
 */
export function formatDailySummary(statuses: PlantStatus[]): string {
  if (statuses.length === 0) {
    return "🌱 <b>PlantPulse</b> · resumen diario\n\nNo hay plantas dadas de alta.";
  }

  const lines: string[] = ["🌱 <b>PlantPulse</b> · resumen diario", ""];
  const counts: DailyCounts = {
    thirsty: 0,
    uncomfortable: 0,
    dark: 0,
    lowBattery: 0,
    offline: 0,
  };

  for (const status of statuses) {
    const name = escapeHtml(status.name);
    const stale = status.minutes_since_reading === null ||
      status.minutes_since_reading > status.offline_after_minutes;

    // Un nodo caído no dice nada del estado de la planta: se reporta el nodo
    // y no se cuenta la planta en el resto de recuentos.
    if (stale) {
      counts.offline += 1;
      lines.push(`📡 ${name} — sin publicar (${formatAge(status.minutes_since_reading)})`);
      continue;
    }

    const issues = dailyIssues(status);
    if (issues.thirsty) counts.thirsty += 1;
    if (issues.cold || issues.hot) counts.uncomfortable += 1;
    if (issues.dark) counts.dark += 1;
    if (issues.lowBattery) counts.lowBattery += 1;

    const metrics = metricParts(status, issues);
    if (metrics.length === 0) {
      lines.push(`❓ ${name} — sin lecturas`);
      continue;
    }

    lines.push(`${dailyEmoji(issues)} ${name} — ${metrics.join(" · ")}`);
  }

  lines.push("", tally(statuses.length, counts));
  return lines.join("\n");
}

interface DailyIssues {
  thirsty: boolean;
  cold: boolean;
  hot: boolean;
  dark: boolean;
  lowBattery: boolean;
}

interface DailyCounts {
  thirsty: number;
  uncomfortable: number;
  dark: number;
  lowBattery: number;
  offline: number;
}

/**
 * Compara una planta con sus umbrales para el resumen. A diferencia de los
 * `judge*` de logic.ts no aplica histéresis ni conoce los avisos abiertos: el
 * resumen es una foto del estado de ahora mismo, no la máquina de estados que
 * decide si abrir o cerrar un aviso.
 *
 * Un umbral nulo (aviso desactivado para esa planta) nunca marca problema.
 */
function belowMoistureMin(status: PlantStatus): boolean {
  return status.soil_moisture_pct !== null &&
    status.soil_moisture_pct < status.moisture_min_pct;
}

function dailyIssues(status: PlantStatus): DailyIssues {
  const temp = status.air_temp_c;
  const peak = status.light_lux_max_24h;

  return {
    thirsty: belowMoistureMin(status) && dryLongEnough(status),
    cold: temp !== null && status.temp_min_c !== null &&
      temp < status.temp_min_c,
    hot: temp !== null && status.temp_max_c !== null &&
      temp > status.temp_max_c,
    dark: peak !== null && status.light_lux_min_24h !== null &&
      peak < status.light_lux_min_24h,
    lowBattery: status.battery_v !== null && status.battery_low_v !== null &&
      status.battery_v < status.battery_low_v,
  };
}

/**
 * Las métricas de una planta en una sola línea. Una métrica sin dato se omite
 * en lugar de imprimirse a cero: el nodo puede no llevar montados el DHT22 o
 * el BH1750, y una temperatura inventada de 0 °C es peor que no decir nada.
 *
 * El umbral solo se imprime junto a la métrica que lo incumple, para que el
 * resumen de un jardín sano quepa de un vistazo.
 */
function metricParts(status: PlantStatus, issues: DailyIssues): string[] {
  const parts: string[] = [];

  const moisture = status.soil_moisture_pct;
  if (moisture !== null) {
    let limit = "";
    if (issues.thirsty) {
      limit = ` (mín. ${formatNumber(status.moisture_min_pct, 0)} %)`;
    } else if (belowMoistureMin(status)) {
      // Seca pero aún sin tocarle riego: se dice cuánto lleva para que el 0 %
      // de una sansevieria no parezca un sensor roto.
      limit = ` (seca desde ${formatAge(status.minutes_dry)})`;
    }
    parts.push(`${formatNumber(moisture, 0)} % humedad${limit}`);
  }

  const temp = status.air_temp_c;
  if (temp !== null) {
    let limit = "";
    if (issues.cold && status.temp_min_c !== null) {
      limit = ` (mín. ${formatNumber(status.temp_min_c, 0)} °C)`;
    } else if (issues.hot && status.temp_max_c !== null) {
      limit = ` (máx. ${formatNumber(status.temp_max_c, 0)} °C)`;
    }
    parts.push(`${formatNumber(temp, 1)} °C${limit}`);
  }

  // Se informa del pico de 24 h y no de la lectura puntual por el mismo motivo
  // que en el aviso de low_light: de noche cualquier planta marca 0 lux.
  const peak = status.light_lux_max_24h;
  if (peak !== null) {
    const limit = issues.dark && status.light_lux_min_24h !== null
      ? ` (mín. ${formatNumber(status.light_lux_min_24h, 0)})`
      : "";
    parts.push(`${formatNumber(peak, 0)} lux${limit}`);
  }

  const voltage = status.battery_v;
  if (voltage !== null) {
    const limit = issues.lowBattery && status.battery_low_v !== null
      ? ` (mín. ${formatNumber(status.battery_low_v, 2)} V)`
      : "";
    parts.push(`🔋 ${formatNumber(voltage, 2)} V${limit}`);
  }

  return parts;
}

/**
 * El problema más urgente manda en el emoji de la línea. La batería va la
 * última: es mantenimiento del nodo, no algo que le esté pasando a la planta.
 */
function dailyEmoji(issues: DailyIssues): string {
  if (issues.thirsty) return EMOJI_BY_KIND.needs_water;
  if (issues.hot) return EMOJI_BY_KIND.temp_high;
  if (issues.cold) return EMOJI_BY_KIND.temp_low;
  if (issues.dark) return EMOJI_BY_KIND.low_light;
  if (issues.lowBattery) return EMOJI_BY_KIND.low_battery;
  return "✅";
}

function tally(total: number, counts: DailyCounts): string {
  const parts = [total === 1 ? "1 planta" : `${total} plantas`];

  if (counts.thirsty > 0) {
    parts.push(
      counts.thirsty === 1 ? "1 necesita agua" : `${counts.thirsty} necesitan agua`,
    );
  }
  if (counts.uncomfortable > 0) {
    parts.push(
      counts.uncomfortable === 1
        ? "1 fuera de su rango de temperatura"
        : `${counts.uncomfortable} fuera de su rango de temperatura`,
    );
  }
  if (counts.dark > 0) {
    parts.push(counts.dark === 1 ? "1 con poca luz" : `${counts.dark} con poca luz`);
  }
  if (counts.lowBattery > 0) {
    parts.push(
      counts.lowBattery === 1
        ? "1 con batería baja"
        : `${counts.lowBattery} con batería baja`,
    );
  }
  if (counts.offline > 0) {
    parts.push(
      counts.offline === 1 ? "1 nodo caído" : `${counts.offline} nodos caídos`,
    );
  }

  if (parts.length === 1) parts.push("todo en orden");
  return parts.join(" · ");
}
