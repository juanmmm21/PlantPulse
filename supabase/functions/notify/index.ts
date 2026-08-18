// Edge Function `notify`: la dispara pg_cron cada 15 minutos (mode "check") y
// una vez al día (mode "daily"). Revisa el estado de las plantas, abre y cierra
// avisos, y manda por Telegram los que estén pendientes de enviar.
//
// Toda la lógica de decisión vive en logic.ts y todo el formato en messages.ts,
// que son puros y tienen tests. Aquí solo queda la fontanería: leer entorno,
// autenticar la llamada, encadenar las peticiones y contar el resultado.

import { evaluateAlerts } from "./logic.ts";
import type { PlantStatus } from "./logic.ts";
import { formatAlertMessage, formatDailySummary } from "./messages.ts";
import {
  fetchOpenAlerts,
  fetchPendingAlerts,
  fetchPlantStatuses,
  insertAlerts,
  markNotified,
  resolveAlerts,
} from "./db.ts";
import type { DbConfig } from "./db.ts";
import { sendTelegramMessage } from "./telegram.ts";
import type { TelegramConfig } from "./telegram.ts";

interface Environment {
  db: DbConfig;
  telegram: TelegramConfig;
  notifyToken: string;
}

function readEnvironment(): Environment {
  const required = [
    "SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    "TELEGRAM_BOT_TOKEN",
    "TELEGRAM_CHAT_ID",
    "NOTIFY_TOKEN",
  ];
  const values = new Map<string, string>();

  for (const name of required) {
    const value = Deno.env.get(name);
    if (value === undefined || value === "") {
      throw new Error(`Falta la variable de entorno ${name}`);
    }
    values.set(name, value);
  }

  return {
    db: {
      url: values.get("SUPABASE_URL")!,
      serviceRoleKey: values.get("SUPABASE_SERVICE_ROLE_KEY")!,
    },
    telegram: {
      botToken: values.get("TELEGRAM_BOT_TOKEN")!,
      chatId: values.get("TELEGRAM_CHAT_ID")!,
    },
    notifyToken: values.get("NOTIFY_TOKEN")!,
  };
}

/**
 * Comparación en tiempo constante. La URL de la función es pública y la anon
 * key también, así que este token es lo único que impide que un tercero dispare
 * notificaciones; no conviene filtrar por dónde falla la comparación.
 */
function tokenMatches(given: string | null, expected: string): boolean {
  if (given === null || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) {
    diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

interface CheckResult {
  plants: number;
  opened: number;
  resolved: number;
  sent: number;
  failed: number;
}

async function runCheck(env: Environment): Promise<CheckResult> {
  const statuses = await fetchPlantStatuses(env.db);
  const openAlerts = await fetchOpenAlerts(env.db);
  const plan = evaluateAlerts(statuses, openAlerts);

  await resolveAlerts(env.db, plan.toResolveIds);
  await insertAlerts(env.db, plan.toOpen);

  const pending = await fetchPendingAlerts(env.db);
  const statusById = new Map<string, PlantStatus>(
    statuses.map((status) => [status.plant_id, status]),
  );

  let sent = 0;
  let failed = 0;

  for (const alert of pending) {
    const status = statusById.get(alert.plant_id);
    if (status === undefined) {
      // La planta desapareció entre consultas: se cierra el aviso huérfano.
      console.warn(`[notify] aviso ${alert.id} sin planta; se cierra`);
      await resolveAlerts(env.db, [alert.id]);
      continue;
    }

    try {
      await sendTelegramMessage(env.telegram, formatAlertMessage(status, alert.kind));
      await markNotified(env.db, alert.id);
      sent += 1;
    } catch (error) {
      // Un fallo no debe cortar el resto de avisos: el aviso se queda sin
      // notified_at y el siguiente ciclo lo reintenta.
      failed += 1;
      console.error(
        `[notify] no se pudo enviar el aviso ${alert.id} (${alert.kind}):`,
        error instanceof Error ? error.message : error,
      );
    }
  }

  return {
    plants: statuses.length,
    opened: plan.toOpen.length,
    resolved: plan.toResolveIds.length,
    sent,
    failed,
  };
}

async function runDaily(env: Environment): Promise<{ plants: number }> {
  const statuses = await fetchPlantStatuses(env.db);
  await sendTelegramMessage(env.telegram, formatDailySummary(statuses));
  return { plants: statuses.length };
}

async function readMode(request: Request): Promise<string> {
  if (request.method !== "POST") return "check";
  const raw = await request.text();
  if (raw.trim() === "") return "check";

  try {
    const parsed = JSON.parse(raw) as { mode?: unknown };
    return typeof parsed.mode === "string" ? parsed.mode : "check";
  } catch {
    throw new Error("El cuerpo de la petición no es JSON válido");
  }
}

function json(payload: unknown, status: number): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

Deno.serve(async (request: Request): Promise<Response> => {
  let env: Environment;
  try {
    env = readEnvironment();
  } catch (error) {
    console.error("[notify] configuración incompleta:", error);
    return json({ error: "configuración incompleta" }, 500);
  }

  if (!tokenMatches(request.headers.get("x-plantpulse-token"), env.notifyToken)) {
    return json({ error: "token inválido" }, 401);
  }

  try {
    const mode = await readMode(request);

    if (mode === "check") {
      const result = await runCheck(env);
      console.log("[notify] check:", JSON.stringify(result));
      return json({ mode, ...result }, 200);
    }

    if (mode === "daily") {
      const result = await runDaily(env);
      console.log("[notify] daily:", JSON.stringify(result));
      return json({ mode, ...result }, 200);
    }

    return json({ error: `modo desconocido: ${mode}` }, 400);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[notify] fallo:", message);
    return json({ error: message }, 500);
  }
});
