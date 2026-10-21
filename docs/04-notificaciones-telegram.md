# 04 · Notificaciones por Telegram

Cómo hacer que el móvil te avise cuando una planta necesita agua, cuando un nodo deja de publicar o cuando la temperatura o la luz se salen de rango, más un resumen diario de todas las plantas.

No hace falta instalar ninguna app nueva ni publicar nada en la App Store: los mensajes llegan por Telegram, que ya sabe mandar notificaciones al móvil.

## Cómo funciona

Todo pasa dentro de Supabase, sin ningún servidor tuyo:

```text
  pg_cron                Edge Function `notify`            Telegram
  cada 15 min  ────────▶  · lee public.plant_status  ────▶  Bot API  ────▶  tu móvil
  y 1 vez/día             · abre y cierra avisos
                          · manda los pendientes
                                   │
                                   ▼
                          tabla public.alerts
                     (un aviso abierto por planta y tipo)
```

La tabla `alerts` es la que evita que te machaquen a mensajes: un aviso se **abre** una sola vez cuando se cumple la condición, se marca como enviado cuando Telegram lo acepta, y no se vuelve a abrir hasta que se **cierra**. Y para cerrarse no basta con rozar el umbral, tiene que superarlo con margen (histéresis): una planta que se quede oscilando en el 30 % de humedad no te escribe cada media hora.

Los tipos de aviso:

| Aviso | Cuándo salta | Cuándo se cierra |
|---|---|---|
| 💧 Necesita agua | la humedad baja de `moisture_min_pct` (y, si la planta tiene `moisture_dry_minutes`, lleva ese tiempo por debajo) | al llegar a `moisture_min_pct + moisture_hysteresis_pct` (5 puntos por defecto) |
| 📡 El nodo no publica | pasan más de `offline_after_minutes` (3 h por defecto) sin lecturas | en cuanto llega una lectura nueva |
| 🥶 Frío / 🥵 Calor | la temperatura del aire cruza `temp_min_c` o `temp_max_c` | al volver con 1 °C de margen |
| 🌑 Poca luz | el **pico** de luz de las últimas 24 h no llega a `light_lux_min_24h` | al superarlo con un 10 % de margen |
| 🪫 Batería baja | la tensión de la batería del nodo baja de `battery_low_v` (solo [nodos a batería](05-nodos-a-bateria.md)) | al recargarla por encima del umbral con 0,2 V de margen |

> El aviso de luz mira el pico del día y no la lectura del momento a propósito: de noche cualquier planta marca 0 lux y no por eso le falta luz.

Un umbral en `null` desactiva su aviso para esa planta: si `temp_min_c`, `temp_max_c` o `light_lux_min_24h` están vacíos no recibirás avisos de frío, calor ni poca luz por mucho que el nodo lleve el DHT22 y el BH1750 montados. Lo mismo con `battery_low_v`, que viene vacío porque el umbral correcto depende del tipo de batería.

Aparte de los avisos, el **resumen diario** manda una línea por planta con sus tres métricas —humedad, temperatura y pico de luz de 24 h— y solo cita el umbral de la que se está incumpliendo:

```text
🌱 PlantPulse · resumen diario

✅ Dieffenbachia — 52 % humedad · 22,4 °C · 1800 lux
🌑 Poto — 45 % humedad · 21,0 °C · 400 lux (mín. 1200)
📡 Ficus — sin publicar (hace 6 h)

3 plantas · 1 con poca luz · 1 nodo caído
```

Las métricas de un sensor que no está montado se omiten en vez de salir a cero. Mientras un nodo está caído, los avisos que dependen de sus sensores se congelan: su última lectura es vieja y no dice nada del estado actual de la planta. Así un nodo sin WiFi te manda un aviso ("el nodo no publica"), no cuatro.

## 1 · Actualizar el esquema

Abre el **SQL Editor** de tu proyecto de Supabase, pega [`supabase/schema.sql`](../supabase/schema.sql) entero y ejecútalo. Es idempotente: sobre una base que ya tiene lecturas dentro, añade las columnas de configuración de avisos, la tabla `alerts`, la vista `plant_status` y los dos trabajos de cron, sin tocar tus datos.

Si es la primera vez que lo ejecutas te hará falta activar las extensiones `pg_cron` y `pg_net`. El propio archivo las crea, pero también puedes activarlas a mano en **Database → Extensions**.

> Durante los pasos siguientes el cron ya está programado y fallará cada 15 minutos con `Faltan los secretos plantpulse_notify_url / plantpulse_notify_token en Vault`. Es lo esperado: deja de pasar en cuanto termines el paso 4.

## 2 · Crear el bot de Telegram

1.  En Telegram, busca **@BotFather** y mándale `/newbot`.
2.  Te pedirá un nombre visible (p. ej. `PlantPulse`) y un usuario que termine en `bot` (p. ej. `mis_plantas_bot`).
3.  Te responde con un **token** con esta pinta: `7123456789:AAH8kd...`. Guárdalo, es la contraseña del bot.
4.  **Abre un chat con tu bot y mándale cualquier cosa** (por ejemplo `hola`). Un bot no puede escribirte primero: hasta que no le hables, no tiene permiso.
5.  Saca tu `chat_id` pidiéndole a Telegram los mensajes recibidos:

    ```bash
    curl "https://api.telegram.org/bot<TU_TOKEN>/getUpdates"
    ```

    En la respuesta busca `"chat":{"id":123456789,` — ese número es tu `chat_id`. Si sale `{"ok":true,"result":[]}`, es que todavía no le has escrito al bot.

## 3 · Desplegar la función de notificación

Necesitas la [CLI de Supabase](https://supabase.com/docs/guides/cli) (`brew install supabase/tap/supabase` en macOS).

```bash
supabase login
supabase link --project-ref <ref-de-tu-proyecto>   # está en la URL del dashboard

# Secretos de la función: nunca se versionan.
supabase secrets set TELEGRAM_BOT_TOKEN='7123456789:AAH8kd...'
supabase secrets set TELEGRAM_CHAT_ID='123456789'
supabase secrets set NOTIFY_TOKEN="$(openssl rand -hex 32)"

supabase functions deploy notify --no-verify-jwt
```

Dos cosas que conviene entender:

*   **`SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` no hay que configurarlas**: Supabase las inyecta sola en cada Edge Function. La función usa la *service role key* porque tiene que escribir en `alerts`, que está cerrada a `anon`.
*   **`--no-verify-jwt` no deja la función abierta.** La comprobación de JWT que trae Supabase por defecto se satisface con la *anon key*, que es pública (la lleva el firmware dentro). No protege de nada aquí. Quien protege la función es `NOTIFY_TOKEN`: la función rechaza con `401` cualquier petición que no traiga ese token en la cabecera `x-plantpulse-token`.

Apunta el valor de `NOTIFY_TOKEN` que acabas de generar (`supabase secrets list` solo muestra el hash, así que cópialo cuando lo generes; si lo pierdes, genera otro y repite este paso y el siguiente).

## 4 · Guardar la URL y el token en Vault

El cron vive dentro de Postgres y necesita saber a qué URL llamar y con qué token. Eso se guarda en **Vault**, no en el repositorio. En el SQL Editor:

```sql
select vault.create_secret(
    'https://<ref-de-tu-proyecto>.supabase.co/functions/v1/notify',
    'plantpulse_notify_url'
);

select vault.create_secret(
    '<el NOTIFY_TOKEN del paso anterior>',
    'plantpulse_notify_token'
);
```

Si te equivocas al copiarlos, se actualizan con `vault.update_secret(<id>, '<valor nuevo>')`; los ids salen de `select id, name from vault.secrets;`.

## 5 · Probar sin esperar al cron

Dispara la función a mano desde el SQL Editor:

```sql
select public.invoke_notify('daily');
```

Debería llegarte al móvil el resumen diario en unos segundos. Si no llega, mira los logs en **Edge Functions → notify → Logs** del dashboard.

También puedes llamarla directamente con `curl`, que da el error en pantalla:

```bash
curl -i -X POST "https://<ref>.supabase.co/functions/v1/notify" \
  -H "x-plantpulse-token: <tu NOTIFY_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"mode":"check"}'
```

Una respuesta sana es un `200` con un resumen de lo que hizo:

```json
{"mode":"check","plants":1,"opened":0,"resolved":0,"sent":0,"failed":0}
```

## 6 · Ajustar los umbrales de cada planta

Todos los umbrales viven en la tabla `plants`, una fila por planta. Se cambian desde el **Table Editor** o con SQL:

```sql
update public.plants
set moisture_min_pct        = 35,   -- por debajo de esto, a regar
    moisture_hysteresis_pct = 5,    -- margen para dar el aviso por resuelto
    moisture_dry_minutes    = null, -- null = avisar en cuanto baje del mínimo
    temp_min_c              = 12,   -- null = sin aviso de frío
    temp_max_c              = 30,   -- null = sin aviso de calor
    light_lux_min_24h       = 800,  -- null = sin aviso de poca luz
    battery_low_v           = null, -- solo nodos a batería (LiPo: 3.5)
    offline_after_minutes   = 180   -- 6 ciclos de 30 min sin publicar
where name = 'Monstera';
```

### Plantas de riego espaciado

A una sansevieria, una suculenta o un cactus no se les riega cuando el sustrato se seca, sino cuando **lleva un tiempo** seco. Para eso está `moisture_dry_minutes`: el aviso de riego solo salta cuando la humedad lleva al menos ese tiempo seguido por debajo de `moisture_min_pct`.

```sql
update public.plants
set moisture_min_pct        = 1,     -- el sensor satura a 0 % en seco: < 1 % es "seco del todo"
    moisture_hysteresis_pct = 9,     -- la racha solo se reinicia al pasar del 10 %
    moisture_dry_minutes    = 2880   -- 2 días seguidos a 0 % antes de avisar
where name = 'Sansevieria';
```

La racha seca la calcula la vista `plant_status` (`minutes_dry`) desde la primera lectura bajo el mínimo posterior al último riego. El "último riego" es la última lectura que llegó al nivel de recuperación (`moisture_min_pct + moisture_hysteresis_pct`), no la última por encima del mínimo: así el ruido del sensor rondando el 0 % no reinicia la cuenta. Mientras la racha no se cumple, el resumen diario muestra la planta en verde con cuánto lleva seca, `0 % humedad (seca desde hace 20 h)`, para que un 0 % no parezca un sensor roto.

Los umbrales de aire y luz solo tienen sentido en los nodos que lleven DHT22 y BH1750. En los que no los lleven, déjalos a `null` y esos avisos quedan desactivados — que es como vienen de fábrica, para que quien monte solo el sensor de suelo no reciba avisos de sensores que no tiene.

### Valores de partida

No hay un número universal: depende de la especie y de dónde esté la maceta. Estos sirven para arrancar y afinar después con lo que veas en `readings`:

| Tipo de planta | `moisture_min_pct` | `temp_min_c` | `temp_max_c` | `light_lux_min_24h` |
|---|---|---|---|---|
| Tropical de interior (monstera, poto, ficus) | 30–35 | 12 | 32 | 800 |
| Suculenta o cactus | 15–20 | 8 | 38 | 2000 |
| Sansevieria (riego espaciado: `moisture_dry_minutes = 2880`) | 1 | 10 | 32 | 300 |
| Helecho o calathea (les gusta húmedo y a la sombra) | 40–45 | 14 | 30 | 300 |
| Aromáticas (albahaca, menta) | 35–40 | 10 | 32 | 1500 |

Sobre la luz, para hacerse una idea de la escala que mide el BH1750 en casa: un salón bien iluminado a media tarde ronda los 200–500 lux, junto a una ventana orientada al sur se llega a 2000–5000, y un día nublado en el exterior pasa de 10 000. Por eso el umbral se compara contra el **pico** de 24 h y no contra la media.

> Antes de fijar el umbral de luz, deja pasar un día entero y mira qué pico registra de verdad ese sitio:
>
> ```sql
> select max(light_lux) as pico_24h, max(air_temp_c) as temp_max, min(air_temp_c) as temp_min
> from public.readings
> where plant_id = '<uuid>' and created_at > now() - interval '24 hours';
> ```
>
> Si pones un mínimo por encima del pico que la planta ve normalmente, el aviso de poca luz se queda abierto para siempre y deja de significar nada.

Para silenciar una planta temporalmente (obras, vacaciones, la tienes en remojo):

```sql
update public.plants set alerts_enabled = false where name = 'Monstera';
```

Al silenciarla se cierran sus avisos abiertos, así que al volver a activarla te avisará de nuevo si el problema sigue.

## 7 · Cambiar la frecuencia o la hora del resumen

Los dos trabajos programados se ven así:

```sql
select jobname, schedule, command from cron.job;
```

Vienen configurados a `*/15 * * * *` (revisión) y `0 7 * * *` (resumen diario). **`pg_cron` programa en UTC**, así que las 07:00 UTC son las 09:00 en España en horario de verano y las 08:00 en invierno. Para cambiarlo:

```sql
select cron.unschedule('plantpulse-daily');
select cron.schedule('plantpulse-daily', '0 6 * * *',
                     $$select public.invoke_notify('daily')$$);
```

No tiene sentido bajar la revisión muy por debajo de los 15 minutos: el nodo solo publica cada 30, así que no habría nada nuevo que mirar.

## Problemas típicos

| Síntoma | Causa habitual |
|---|---|
| `{"ok":true,"result":[]}` en `getUpdates` | todavía no le has escrito tú al bot; háblale primero |
| La función responde `401 token inválido` | el `NOTIFY_TOKEN` del secreto de Vault no coincide con el de la función |
| La función responde `500 configuración incompleta` | falta algún `supabase secrets set`; el mensaje del log dice cuál |
| El cron falla con `Faltan los secretos ...` | no has hecho el paso 4, o los nombres de los secretos no son exactamente `plantpulse_notify_url` y `plantpulse_notify_token` |
| Llega el resumen diario pero nunca los avisos | mira `select * from public.alerts order by opened_at desc;`: si no hay filas, es que ninguna condición se está cumpliendo (revisa los umbrales) |
| Un aviso se queda con `notified_at` nulo | Telegram rechazó el mensaje; el siguiente ciclo lo reintenta solo. El motivo está en los logs de la función |
| Avisos de "el nodo no publica" a diario | el nodo se queda sin WiFi o sin batería; sube `offline_after_minutes` si tu red tiene cortes largos |
| Un nodo a batería nunca avisa de batería baja | `battery_low_v` está a `null` para esa planta, o el nodo no envía `battery_v` (`HAS_BATTERY_MONITOR 0` en su `config.h`) |

## Y ya está

Con esto el sistema está completo: el nodo mide y publica, la base de datos decide qué es un problema, y Telegram te lo cuenta. Si quieres consultar el estado en cualquier momento sin esperar al resumen, la vista `plant_status` responde a todo con una sola petición REST — el `curl` de ejemplo está en el [README](../README.md#data-contract).
