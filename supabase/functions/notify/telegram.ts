// Cliente mínimo de la Bot API de Telegram. Solo se necesita sendMessage, así
// que no entra ninguna dependencia: es un POST con un JSON.

export interface TelegramConfig {
  botToken: string;
  chatId: string;
}

const TELEGRAM_TIMEOUT_MS = 10_000;

/**
 * Envía un mensaje al chat configurado. Lanza si Telegram responde error:
 * quien llama decide si reintenta, y dejar el aviso sin marcar como notificado
 * hace que el siguiente ciclo lo reintente solo.
 */
export async function sendTelegramMessage(
  config: TelegramConfig,
  text: string,
): Promise<void> {
  const url = `https://api.telegram.org/bot${config.botToken}/sendMessage`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TELEGRAM_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: config.chatId,
        text,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
      signal: controller.signal,
    });

    // El cuerpo se lee siempre: Telegram explica el motivo del fallo ahí
    // (chat_id equivocado, bot bloqueado, HTML mal formado...).
    const body = await response.text();
    if (!response.ok) {
      throw new Error(
        `Telegram respondió ${response.status}: ${body.slice(0, 500)}`,
      );
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error(
        `Telegram no respondió en ${TELEGRAM_TIMEOUT_MS} ms`,
      );
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
