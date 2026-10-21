// Tests del formato de los mensajes de Telegram.
//
//   node --test supabase/functions/notify/

import test from "node:test";
import assert from "node:assert/strict";

import type { PlantStatus } from "./logic.ts";
import {
  escapeHtml,
  formatAge,
  formatAlertMessage,
  formatDailySummary,
  formatDuration,
  formatNumber,
} from "./messages.ts";

function status(overrides: Partial<PlantStatus> = {}): PlantStatus {
  return {
    plant_id: "11111111-1111-1111-1111-111111111111",
    name: "Monstera",
    species: null,
    location: "Salón",
    alerts_enabled: true,
    moisture_min_pct: 30,
    moisture_recovery_pct: 35,
    temp_min_c: null,
    temp_max_c: null,
    light_lux_min_24h: null,
    offline_after_minutes: 180,
    soil_moisture_pct: 50,
    air_temp_c: null,
    air_humidity_pct: null,
    light_lux: null,
    light_lux_max_24h: null,
    last_reading_at: "2026-08-18T10:00:00Z",
    minutes_since_reading: 4,
    battery_low_v: null,
    battery_v: null,
    moisture_dry_minutes: null,
    minutes_dry: null,
    ...overrides,
  };
}

test("escapa solo lo que exige el parse_mode HTML de Telegram", () => {
  assert.equal(escapeHtml("Ficus & <b>Poto</b>"), "Ficus &amp; &lt;b&gt;Poto&lt;/b&gt;");
  assert.equal(escapeHtml("Sansevieria"), "Sansevieria");
});

test("formatNumber usa coma decimal", () => {
  assert.equal(formatNumber(23.456, 0), "23");
  assert.equal(formatNumber(8.46, 1), "8,5");
  assert.equal(formatNumber(12, 1), "12,0");
  // toFixed redondea sobre el valor binario real, así que 8.45 (que en coma
  // flotante es un pelín menor) baja a 8,4. Se documenta aquí para que nadie
  // lo tome por un fallo la próxima vez que lo vea.
  assert.equal(formatNumber(8.45, 1), "8,4");
});

test("formatAge cambia de unidad según la antigüedad", () => {
  assert.equal(formatAge(null), "nunca");
  assert.equal(formatAge(4), "hace 4 min");
  assert.equal(formatAge(59), "hace 59 min");
  assert.equal(formatAge(60), "hace 1 h");
  assert.equal(formatAge(300), "hace 5 h");
  assert.equal(formatAge(60 * 48), "hace 2 días");
});

test("formatDuration prefiere horas cuando son justas", () => {
  assert.equal(formatDuration(180), "3 h");
  assert.equal(formatDuration(90), "90 min");
});

test("el aviso de riego lleva el valor medido y el umbral", () => {
  const mensaje = formatAlertMessage(
    status({ soil_moisture_pct: 23 }),
    "needs_water",
  );

  assert.match(mensaje, /🌱 <b>Monstera<\/b> · Salón/);
  assert.match(mensaje, /💧 <b>Necesita agua<\/b>/);
  assert.match(mensaje, /Humedad del suelo: 23 % \(umbral: 30 %\)/);
  assert.match(mensaje, /Última lectura: hace 4 min/);
});

test("el aviso de riego espaciado dice cuánto lleva seca", () => {
  const mensaje = formatAlertMessage(
    status({
      moisture_min_pct: 1,
      soil_moisture_pct: 0,
      moisture_dry_minutes: 2880,
      minutes_dry: 2900,
    }),
    "needs_water",
  );

  assert.match(mensaje, /Humedad del suelo: 0 % \(umbral: 1 %\)\nSeca desde hace 2 días\n/);
});

test("el aviso de riego normal no habla de rachas", () => {
  const mensaje = formatAlertMessage(status({ soil_moisture_pct: 23 }), "needs_water");

  assert.doesNotMatch(mensaje, /Seca desde/);
});

test("el resumen diario no pide agua para una planta seca que aún no la necesita", () => {
  const resumen = formatDailySummary([
    status({
      name: "Sansevieria",
      moisture_min_pct: 1,
      soil_moisture_pct: 0,
      moisture_dry_minutes: 2880,
      minutes_dry: 1200,
    }),
  ]);

  assert.match(resumen, /✅ Sansevieria — 0 % humedad \(seca desde hace 20 h\)/);
  assert.match(resumen, /1 planta · todo en orden/);
});

test("el resumen diario pide agua cuando la racha seca se cumple", () => {
  const resumen = formatDailySummary([
    status({
      name: "Sansevieria",
      moisture_min_pct: 1,
      soil_moisture_pct: 0,
      moisture_dry_minutes: 2880,
      minutes_dry: 3000,
    }),
  ]);

  assert.match(resumen, /💧 Sansevieria — 0 % humedad \(mín\. 1 %\)/);
  assert.match(resumen, /1 planta · 1 necesita agua/);
});

test("el aviso de nodo caído dice cuánto lleva sin publicar y su límite", () => {
  const mensaje = formatAlertMessage(
    status({ minutes_since_reading: 300 }),
    "node_offline",
  );

  assert.match(mensaje, /📡 <b>El nodo no publica<\/b>/);
  assert.match(mensaje, /Última lectura: hace 5 h \(límite: 3 h\)/);
});

test("una planta sin ubicación no arrastra un separador suelto", () => {
  const mensaje = formatAlertMessage(status({ location: null }), "needs_water");

  assert.match(mensaje, /^🌱 <b>Monstera<\/b>\n/);
  assert.doesNotMatch(mensaje, /·/);
});

test("el nombre de la planta se escapa dentro del mensaje", () => {
  const mensaje = formatAlertMessage(
    status({ name: "Poto <test> & cía", soil_moisture_pct: 10 }),
    "needs_water",
  );

  assert.match(mensaje, /Poto &lt;test&gt; &amp; cía/);
});

test("el aviso de frío y el de calor citan el umbral que se cruzó", () => {
  const frio = formatAlertMessage(
    status({ temp_min_c: 12, air_temp_c: 8.5 }),
    "temp_low",
  );
  assert.match(frio, /🥶 <b>Frío<\/b>/);
  assert.match(frio, /Temperatura del aire: 8,5 °C \(mínimo: 12,0 °C\)/);

  const calor = formatAlertMessage(
    status({ temp_max_c: 30, air_temp_c: 33.2 }),
    "temp_high",
  );
  assert.match(calor, /🥵 <b>Calor<\/b>/);
  assert.match(calor, /Temperatura del aire: 33,2 °C \(máximo: 30,0 °C\)/);
});

test("el aviso de poca luz habla del pico de 24 h", () => {
  const mensaje = formatAlertMessage(
    status({ light_lux_min_24h: 800, light_lux_max_24h: 120 }),
    "low_light",
  );

  assert.match(mensaje, /🌑 <b>Poca luz<\/b>/);
  assert.match(mensaje, /Pico de luz en 24 h: 120 lux \(mínimo: 800 lux\)/);
});

test("el aviso de batería baja da la tensión, el umbral y qué hacer", () => {
  const mensaje = formatAlertMessage(
    status({ battery_low_v: 3.5, battery_v: 3.418 }),
    "low_battery",
  );

  assert.match(mensaje, /🪫 <b>Batería baja<\/b>/);
  assert.match(mensaje, /Batería: 3,42 V \(umbral: 3,50 V\)/);
  assert.match(mensaje, /Cárgala antes de que el nodo deje de publicar\./);
});

test("el resumen diario informa de la batería de los nodos que la miden", () => {
  const resumen = formatDailySummary([
    status({ name: "Pilea", soil_moisture_pct: 41, battery_low_v: 3.5, battery_v: 3.96 }),
  ]);

  assert.match(resumen, /✅ Pilea — 41 % humedad · 🔋 3,96 V$/m);
  assert.match(resumen, /1 planta · todo en orden/);
});

test("la batería baja se marca en el resumen, pero la sed manda en el emoji", () => {
  const soloBateria = formatDailySummary([
    status({ name: "Pilea", soil_moisture_pct: 41, battery_low_v: 3.5, battery_v: 3.41 }),
  ]);
  assert.match(soloBateria, /🪫 Pilea — 41 % humedad · 🔋 3,41 V \(mín\. 3,50 V\)/);
  assert.match(soloBateria, /1 planta · 1 con batería baja/);

  const conSed = formatDailySummary([
    status({ name: "Pilea", soil_moisture_pct: 12, battery_low_v: 3.5, battery_v: 3.41 }),
  ]);
  assert.match(conSed, /💧 Pilea/);
  assert.match(conSed, /1 planta · 1 necesita agua · 1 con batería baja/);
});

test("el resumen diario clasifica cada planta y cierra con el recuento", () => {
  const resumen = formatDailySummary([
    status({ name: "Monstera", soil_moisture_pct: 45 }),
    status({ name: "Ficus", soil_moisture_pct: 22 }),
    status({ name: "Poto", minutes_since_reading: 360 }),
  ]);

  assert.match(resumen, /✅ Monstera — 45 % humedad/);
  assert.match(resumen, /💧 Ficus — 22 % humedad \(mín\. 30 %\)/);
  assert.match(resumen, /📡 Poto — sin publicar \(hace 6 h\)/);
  assert.match(resumen, /3 plantas · 1 necesita agua · 1 nodo caído/);
});

test("el resumen diario informa de temperatura y luz junto a la humedad", () => {
  const resumen = formatDailySummary([
    status({
      name: "Dieffenbachia",
      soil_moisture_pct: 45,
      air_temp_c: 22.4,
      light_lux_max_24h: 1800,
      temp_min_c: 13,
      temp_max_c: 30,
      light_lux_min_24h: 1200,
    }),
  ]);

  assert.match(resumen, /✅ Dieffenbachia — 45 % humedad · 22,4 °C · 1800 lux/);
  assert.match(resumen, /1 planta · todo en orden/);
});

test("el resumen diario marca el umbral solo de la métrica que falla", () => {
  const frio = formatDailySummary([
    status({
      soil_moisture_pct: 45,
      air_temp_c: 9.2,
      light_lux_max_24h: 1800,
      temp_min_c: 13,
      temp_max_c: 30,
      light_lux_min_24h: 1200,
    }),
  ]);

  assert.match(frio, /🥶 Monstera — 45 % humedad · 9,2 °C \(mín\. 13 °C\) · 1800 lux/);
  assert.match(frio, /1 planta · 1 fuera de su rango de temperatura/);

  const oscuro = formatDailySummary([
    status({
      soil_moisture_pct: 45,
      air_temp_c: 22,
      light_lux_max_24h: 400,
      temp_min_c: 13,
      temp_max_c: 30,
      light_lux_min_24h: 1200,
    }),
  ]);

  assert.match(oscuro, /🌑 Monstera — 45 % humedad · 22,0 °C · 400 lux \(mín\. 1200\)/);
  assert.match(oscuro, /1 planta · 1 con poca luz/);
});

test("el calor manda sobre la falta de luz en el emoji, y la sed sobre todo", () => {
  const calor = formatDailySummary([
    status({
      soil_moisture_pct: 45,
      air_temp_c: 34,
      light_lux_max_24h: 400,
      temp_max_c: 30,
      light_lux_min_24h: 1200,
    }),
  ]);
  assert.match(calor, /🥵 Monstera/);

  const sed = formatDailySummary([
    status({
      soil_moisture_pct: 12,
      air_temp_c: 34,
      light_lux_max_24h: 400,
      temp_max_c: 30,
      light_lux_min_24h: 1200,
    }),
  ]);
  assert.match(sed, /💧 Monstera/);
  assert.match(sed, /1 planta · 1 necesita agua · 1 fuera de su rango de temperatura · 1 con poca luz/);
});

test("el resumen diario omite las métricas de los sensores que no hay", () => {
  // Nodo sin DHT22 ni BH1750: se informa de la humedad y nada más, en vez de
  // inventar un 0 °C que parecería una helada.
  const resumen = formatDailySummary([status({ soil_moisture_pct: 45 })]);

  assert.match(resumen, /✅ Monstera — 45 % humedad$/m);
  assert.doesNotMatch(resumen, /°C/);
  assert.doesNotMatch(resumen, /lux/);
});

test("un umbral desactivado nunca marca problema en el resumen", () => {
  // temp_min_c / light_lux_min_24h nulos = aviso desactivado para esa planta:
  // se muestra el valor medido, pero sin juzgarlo.
  const resumen = formatDailySummary([
    status({ soil_moisture_pct: 45, air_temp_c: -4, light_lux_max_24h: 0 }),
  ]);

  assert.match(resumen, /✅ Monstera — 45 % humedad · -4,0 °C · 0 lux/);
  assert.match(resumen, /1 planta · todo en orden/);
});

test("el resumen diario de un jardín sano lo dice explícitamente", () => {
  const resumen = formatDailySummary([status({ soil_moisture_pct: 45 })]);

  assert.match(resumen, /1 planta · todo en orden/);
});

test("el resumen diario aguanta que no haya plantas dadas de alta", () => {
  const resumen = formatDailySummary([]);

  assert.match(resumen, /No hay plantas dadas de alta/);
});
