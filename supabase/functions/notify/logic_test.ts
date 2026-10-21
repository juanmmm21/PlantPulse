// Tests de la lógica de avisos. Se ejecutan con el runner nativo de Node:
//
//   node --test supabase/functions/notify/
//
// logic.ts no usa ninguna API de Deno, así que corre igual en Node (donde se
// prueba) y en Deno (donde se despliega).

import test from "node:test";
import assert from "node:assert/strict";

import { evaluateAlerts } from "./logic.ts";
import type { OpenAlert, PlantStatus } from "./logic.ts";

const PLANT = "11111111-1111-1111-1111-111111111111";

/** Planta sana por defecto: regada, con el nodo publicando y sin umbrales de aire. */
function status(overrides: Partial<PlantStatus> = {}): PlantStatus {
  return {
    plant_id: PLANT,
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
    minutes_since_reading: 10,
    battery_low_v: null,
    battery_v: null,
    moisture_dry_minutes: null,
    minutes_dry: null,
    ...overrides,
  };
}

function openAlert(kind: OpenAlert["kind"], id = 1): OpenAlert {
  return { id, plant_id: PLANT, kind };
}

test("abre needs_water cuando la humedad baja del umbral", () => {
  const plan = evaluateAlerts([status({ soil_moisture_pct: 23 })], []);

  assert.equal(plan.toOpen.length, 1);
  assert.equal(plan.toOpen[0].kind, "needs_water");
  assert.deepEqual(plan.toOpen[0].detail, {
    soil_moisture_pct: 23,
    moisture_min_pct: 30,
  });
  assert.deepEqual(plan.toResolveIds, []);
});

test("no vuelve a abrir un aviso que ya está abierto", () => {
  const plan = evaluateAlerts(
    [status({ soil_moisture_pct: 23 })],
    [openAlert("needs_water")],
  );

  assert.deepEqual(plan.toOpen, []);
  assert.deepEqual(plan.toResolveIds, []);
});

test("la histéresis mantiene needs_water abierto entre el umbral y la recuperación", () => {
  // 32 % ya no está por debajo de 30, pero tampoco llega a los 35 de cierre.
  const plan = evaluateAlerts(
    [status({ soil_moisture_pct: 32 })],
    [openAlert("needs_water")],
  );

  assert.deepEqual(plan.toOpen, []);
  assert.deepEqual(plan.toResolveIds, []);
});

test("cierra needs_water al alcanzar el nivel de recuperación", () => {
  const plan = evaluateAlerts(
    [status({ soil_moisture_pct: 35 })],
    [openAlert("needs_water", 7)],
  );

  assert.deepEqual(plan.toOpen, []);
  assert.deepEqual(plan.toResolveIds, [7]);
});

test("una planta de riego espaciado no avisa hasta cumplir su tiempo seca", () => {
  // Sansevieria: 0 % durante un día no es motivo de riego si pide dos.
  const plan = evaluateAlerts(
    [status({
      moisture_min_pct: 1,
      moisture_recovery_pct: 10,
      soil_moisture_pct: 0,
      moisture_dry_minutes: 2880,
      minutes_dry: 1440,
    })],
    [],
  );

  assert.deepEqual(plan.toOpen, []);
  assert.deepEqual(plan.toResolveIds, []);
});

test("cumplido el tiempo seca se abre needs_water con la racha en el detalle", () => {
  const plan = evaluateAlerts(
    [status({
      moisture_min_pct: 1,
      moisture_recovery_pct: 10,
      soil_moisture_pct: 0,
      moisture_dry_minutes: 2880,
      minutes_dry: 2900,
    })],
    [],
  );

  assert.equal(plan.toOpen.length, 1);
  assert.equal(plan.toOpen[0].kind, "needs_water");
  assert.deepEqual(plan.toOpen[0].detail, {
    soil_moisture_pct: 0,
    moisture_min_pct: 1,
    minutes_dry: 2900,
    moisture_dry_minutes: 2880,
  });
});

test("una racha seca sin calcular no abre el aviso de riego espaciado", () => {
  const plan = evaluateAlerts(
    [status({ soil_moisture_pct: 0, moisture_dry_minutes: 2880, minutes_dry: null })],
    [],
  );

  assert.deepEqual(plan.toOpen, []);
});

test("el riego cierra el aviso de riego espaciado como cualquier otro", () => {
  const plan = evaluateAlerts(
    [status({
      moisture_min_pct: 1,
      moisture_recovery_pct: 10,
      soil_moisture_pct: 38,
      moisture_dry_minutes: 2880,
      minutes_dry: null,
    })],
    [openAlert("needs_water", 7)],
  );

  assert.deepEqual(plan.toResolveIds, [7]);
});

test("una planta sin ninguna lectura cuenta como nodo caído", () => {
  const plan = evaluateAlerts(
    [status({ minutes_since_reading: null, last_reading_at: null, soil_moisture_pct: null })],
    [],
  );

  assert.equal(plan.toOpen.length, 1);
  assert.equal(plan.toOpen[0].kind, "node_offline");
});

test("abre node_offline al pasar el límite de minutos", () => {
  const plan = evaluateAlerts([status({ minutes_since_reading: 200 })], []);

  assert.equal(plan.toOpen.length, 1);
  assert.equal(plan.toOpen[0].kind, "node_offline");
  assert.deepEqual(plan.toOpen[0].detail, {
    minutes_since_reading: 200,
    offline_after_minutes: 180,
    last_reading_at: "2026-08-18T10:00:00Z",
  });
});

test("cierra node_offline en cuanto vuelven las lecturas", () => {
  const plan = evaluateAlerts(
    [status({ minutes_since_reading: 5 })],
    [openAlert("node_offline", 3)],
  );

  assert.deepEqual(plan.toResolveIds, [3]);
});

test("con el nodo caído no se abren avisos basados en la última lectura", () => {
  // La lectura dice 10 % de humedad, pero es de hace ocho horas: no se puede
  // afirmar que la planta tenga sed ahora mismo.
  const plan = evaluateAlerts(
    [status({ minutes_since_reading: 480, soil_moisture_pct: 10 })],
    [],
  );

  assert.deepEqual(plan.toOpen.map((a) => a.kind), ["node_offline"]);
});

test("con el nodo caído tampoco se cierran los avisos de sensor abiertos", () => {
  const plan = evaluateAlerts(
    [status({ minutes_since_reading: 480, soil_moisture_pct: 90 })],
    [openAlert("needs_water", 4)],
  );

  assert.deepEqual(plan.toResolveIds, []);
});

test("temp_low abre por debajo del mínimo y cierra con un grado de margen", () => {
  const frio = evaluateAlerts([status({ temp_min_c: 12, air_temp_c: 8.5 })], []);
  assert.deepEqual(frio.toOpen.map((a) => a.kind), ["temp_low"]);

  const enMargen = evaluateAlerts(
    [status({ temp_min_c: 12, air_temp_c: 12.5 })],
    [openAlert("temp_low", 9)],
  );
  assert.deepEqual(enMargen.toResolveIds, []);

  const recuperado = evaluateAlerts(
    [status({ temp_min_c: 12, air_temp_c: 13 })],
    [openAlert("temp_low", 9)],
  );
  assert.deepEqual(recuperado.toResolveIds, [9]);
});

test("temp_high abre por encima del máximo y cierra con un grado de margen", () => {
  const calor = evaluateAlerts([status({ temp_max_c: 30, air_temp_c: 33 })], []);
  assert.deepEqual(calor.toOpen.map((a) => a.kind), ["temp_high"]);

  const enMargen = evaluateAlerts(
    [status({ temp_max_c: 30, air_temp_c: 29.5 })],
    [openAlert("temp_high", 2)],
  );
  assert.deepEqual(enMargen.toResolveIds, []);

  const recuperado = evaluateAlerts(
    [status({ temp_max_c: 30, air_temp_c: 29 })],
    [openAlert("temp_high", 2)],
  );
  assert.deepEqual(recuperado.toResolveIds, [2]);
});

test("low_light compara el pico de 24 h, no la lectura puntual", () => {
  // De noche light_lux es 0 y aun así el día tuvo luz de sobra: no hay aviso.
  const deNoche = evaluateAlerts(
    [status({ light_lux_min_24h: 800, light_lux: 0, light_lux_max_24h: 2500 })],
    [],
  );
  assert.deepEqual(deNoche.toOpen, []);

  const aOscuras = evaluateAlerts(
    [status({ light_lux_min_24h: 800, light_lux: 0, light_lux_max_24h: 120 })],
    [],
  );
  assert.deepEqual(aOscuras.toOpen.map((a) => a.kind), ["low_light"]);
});

test("low_light necesita superar el mínimo con un 10 % de margen para cerrarse", () => {
  const justo = evaluateAlerts(
    [status({ light_lux_min_24h: 800, light_lux_max_24h: 820 })],
    [openAlert("low_light", 5)],
  );
  assert.deepEqual(justo.toResolveIds, []);

  const holgado = evaluateAlerts(
    [status({ light_lux_min_24h: 800, light_lux_max_24h: 900 })],
    [openAlert("low_light", 5)],
  );
  assert.deepEqual(holgado.toResolveIds, [5]);
});

test("low_battery abre por debajo del umbral con la tensión en el detalle", () => {
  const plan = evaluateAlerts(
    [status({ battery_low_v: 3.5, battery_v: 3.42 })],
    [],
  );

  assert.deepEqual(plan.toOpen.map((a) => a.kind), ["low_battery"]);
  assert.deepEqual(plan.toOpen[0].detail, { battery_v: 3.42, battery_low_v: 3.5 });
});

test("low_battery solo se cierra al recargar por encima del margen", () => {
  // Tras dormir, la celda rebota unas centésimas: eso no cuenta como recarga.
  const rebote = evaluateAlerts(
    [status({ battery_low_v: 3.5, battery_v: 3.58 })],
    [openAlert("low_battery", 11)],
  );
  assert.deepEqual(rebote.toResolveIds, []);

  const recargada = evaluateAlerts(
    [status({ battery_low_v: 3.5, battery_v: 3.7 })],
    [openAlert("low_battery", 11)],
  );
  assert.deepEqual(recargada.toResolveIds, [11]);
});

test("un nodo enchufado (sin battery_v) nunca abre low_battery", () => {
  const plan = evaluateAlerts(
    [status({ battery_low_v: 3.5, battery_v: null })],
    [],
  );

  assert.deepEqual(plan.toOpen, []);
});

test("con el nodo caído por batería agotada el aviso de batería sigue abierto", () => {
  const plan = evaluateAlerts(
    [status({ battery_low_v: 3.5, battery_v: 3.9, minutes_since_reading: 900 })],
    [openAlert("low_battery", 12)],
  );

  assert.deepEqual(plan.toOpen.map((a) => a.kind), ["node_offline"]);
  assert.deepEqual(plan.toResolveIds, []);
});

test("quitar un umbral cierra su aviso", () => {
  const plan = evaluateAlerts(
    [status({ temp_min_c: null, air_temp_c: -5 })],
    [openAlert("temp_low", 8)],
  );

  assert.deepEqual(plan.toResolveIds, [8]);
});

test("un sensor que no está montado no abre ni cierra nada", () => {
  const plan = evaluateAlerts(
    [status({ temp_min_c: 12, air_temp_c: null })],
    [openAlert("temp_low", 6)],
  );

  assert.deepEqual(plan.toOpen, []);
  assert.deepEqual(plan.toResolveIds, []);
});

test("silenciar una planta cierra todo lo suyo y no abre nada nuevo", () => {
  const plan = evaluateAlerts(
    [status({ alerts_enabled: false, soil_moisture_pct: 5, minutes_since_reading: 999 })],
    [openAlert("needs_water", 1), openAlert("node_offline", 2)],
  );

  assert.deepEqual(plan.toOpen, []);
  assert.deepEqual(plan.toResolveIds.sort(), [1, 2]);
});

test("los avisos de una planta no se mezclan con los de otra", () => {
  const otra = "22222222-2222-2222-2222-222222222222";
  const plan = evaluateAlerts(
    [
      status({ soil_moisture_pct: 20 }),
      status({ plant_id: otra, name: "Ficus", soil_moisture_pct: 20 }),
    ],
    [{ id: 1, plant_id: otra, kind: "needs_water" }],
  );

  // Solo la primera planta necesita aviso nuevo; la otra ya lo tenía abierto.
  assert.equal(plan.toOpen.length, 1);
  assert.equal(plan.toOpen[0].plant_id, PLANT);
});
