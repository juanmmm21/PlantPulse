// Composición de los mensajes de Telegram. Igual que logic.ts, es código puro:
// entra un estado y sale una cadena, sin red de por medio.
//
// Los mensajes van en `parse_mode: HTML` porque es el modo de Telegram que
// menos caracteres obliga a escapar (solo `&`, `<` y `>`), frente a MarkdownV2
// que exige escapar hasta los puntos y los guiones.

import type { AlertKind, PlantStatus } from "./logic.ts";

const EMOJI_BY_KIND: Record<AlertKind, string> = {
  needs_water: "💧",
  node_offline: "📡",
  temp_low: "🥶",
  temp_high: "🥵",
  low_light: "🌑",
};

const TITLE_BY_KIND: Record<AlertKind, string> = {
  needs_water: "Necesita agua",
  node_offline: "El nodo no publica",
  temp_low: "Frío",
  temp_high: "Calor",
  low_light: "Poca luz",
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
      return [
        `Humedad del suelo: ${formatNumber(moisture, 0)} % ` +
        `(umbral: ${formatNumber(status.moisture_min_pct, 0)} %)`,
        lastReading,
      ];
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
  let thirsty = 0;
  let offline = 0;

  for (const status of statuses) {
    const name = escapeHtml(status.name);
    const stale = status.minutes_since_reading === null ||
      status.minutes_since_reading > status.offline_after_minutes;

    if (stale) {
      offline += 1;
      lines.push(`📡 ${name} — sin publicar (${formatAge(status.minutes_since_reading)})`);
      continue;
    }

    const moisture = status.soil_moisture_pct;
    if (moisture !== null && moisture < status.moisture_min_pct) {
      thirsty += 1;
      lines.push(
        `💧 ${name} — ${formatNumber(moisture, 0)} % de humedad ` +
        `(umbral: ${formatNumber(status.moisture_min_pct, 0)} %)`,
      );
    } else if (moisture !== null) {
      lines.push(`✅ ${name} — ${formatNumber(moisture, 0)} % de humedad`);
    } else {
      lines.push(`❓ ${name} — sin lecturas`);
    }
  }

  lines.push("", tally(statuses.length, thirsty, offline));
  return lines.join("\n");
}

function tally(total: number, thirsty: number, offline: number): string {
  const parts = [total === 1 ? "1 planta" : `${total} plantas`];
  if (thirsty > 0) {
    parts.push(thirsty === 1 ? "1 necesita agua" : `${thirsty} necesitan agua`);
  }
  if (offline > 0) {
    parts.push(offline === 1 ? "1 nodo caído" : `${offline} nodos caídos`);
  }
  if (thirsty === 0 && offline === 0) parts.push("todo en orden");
  return parts.join(" · ");
}
