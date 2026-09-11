# 05 · Nodos inalámbricos a batería

Para las macetas pequeñas o las que no tienen un enchufe cerca: un nodo mínimo con **placa + sensor de suelo + batería**, sin cables a ningún sitio. Usa el mismo firmware que el nodo enchufado; lo único que cambia es el `config.h` y el hardware.

Si todavía no tienes montado el backend, empieza por [03 · Puesta en marcha](03-puesta-en-marcha.md): esta guía da por hecho que Supabase ya recibe lecturas.

## Por qué no vale una DevKit con una pila

Lo primero que apetece es coger una de las ESP32 DevKit que ya tienes y colgarle una batería. No funciona, y no por el ESP32: el chip en deep sleep gasta unos 10 µA, pero la **placa** DevKit lleva tres cosas que no se apagan nunca:

| Componente de la DevKit | Consumo permanente |
|---|---|
| Regulador AMS1117 | varios mA solo por estar encendido |
| Chip USB-serie (CP2102 / CH340) | ~1–2 mA aunque no haya USB conectado |
| LED rojo de encendido | ~1–3 mA |

En total, **4–15 mA durmiendo**. Una batería de 1000 mAh dura así **entre 3 y 10 días**. Una placa pensada para batería duerme con **15–25 µA** — cientos de veces menos — y la misma batería pasa a durar **meses**.

El sensor de suelo tiene el mismo problema a menor escala: consume ~5 mA en cuanto le das corriente. Por eso en los nodos a batería su `VCC` no va a `3V3` sino a un GPIO que el firmware enciende solo durante el medio segundo que dura la medida (`PIN_SOIL_POWER`).

**Otras ideas que no funcionan:**

*   **Powerbank USB:** se apagan solas cuando el consumo baja de ~50–100 mA. En cuanto el ESP32 entra en deep sleep el powerbank corta, y ya no vuelve a encender.
*   **Pila de botón (CR2032):** no puede dar los picos de 300–500 mA del WiFi. El ESP32 se reinicia cada vez que intenta conectar.
*   **Dos pilas AA directas:** dan 3 V nuevas y van bajando. A media vida, los picos del WiFi las hunden por debajo de lo que aguanta el chip y empiezan los reinicios. Y no se recargan.
*   **Placa solar:** dentro de casa no llega luz suficiente para compensar ni el consumo en reposo.

## Opción recomendada: XIAO ESP32-C6 + LiPo

La **Seeed Studio XIAO ESP32-C6** mide 21 × 17,5 mm, duerme con ~15 µA y trae el cargador de LiPo integrado: se recarga enchufándola por USB-C sin desconectar nada.

### Qué comprar (por nodo)

| Pieza | Qué es | Precio aprox. |
|---|---|---|
| **Seeed Studio XIAO ESP32-C6** | La placa. Si no quieres soldar los pines, cómprala en versión *pre-soldered* | 5–7 € |
| **Batería LiPo 1S 3,7 V, 500–1000 mAh, con protección** | Las "planas" tipo `603450` (1000 mAh, 6 × 34 × 50 mm) caben pegadas a una maceta pequeña. Que diga *with protection board* / PCM | 4–7 € |
| **2 resistencias iguales de 220 kΩ** | Divisor para que el ADC pueda medir la batería (vale cualquier pareja igual entre 100 kΩ y 470 kΩ) | céntimos |
| **Sensor capacitivo de humedad v1.2** | El mismo que en el nodo grande | ya lo tienes |
| **3 cables dupont hembra–hembra** | Del sensor a la placa | ya los tienes |

**Total por nodo: ~12–15 €** más el sensor.

> ⚠️ **Aquí sí hay que soldar un poco:** la batería va a dos pads de la cara inferior de la placa (`BAT+` y `BAT−`), y el divisor de tensión son dos resistencias. Son cuatro puntos de soldadura; cualquier soldador básico vale. Si prefieres no soldar la batería, mira la [alternativa FireBeetle](#alternativa-sin-soldar-la-batería-firebeetle-2-esp32-e).

### Cableado

| Desde | Hasta |
|---|---|
| Sensor `VCC` | `D2` (GPIO2) — el firmware lo enciende solo al medir |
| Sensor `AOUT` | `D1` / `A1` (GPIO1) |
| Sensor `GND` | `GND` |
| LiPo `+` (rojo) | pad `BAT+` (cara inferior, lado de `D5`) |
| LiPo `−` (negro) | pad `BAT−` (cara inferior, lado de `D8`) |
| Resistencia 1 | entre `BAT+` y `D0` / `A0` |
| Resistencia 2 | entre `D0` / `A0` y `GND` |

```text
  LiPo +  ──┬───────────────► pad BAT+   (cara inferior de la XIAO)
            │
       [R1 220 kΩ]
            │
            ├───────────────► D0 / A0    (medida de batería)
            │
       [R2 220 kΩ]
            │
  LiPo −  ──┴───────────────► pad BAT−   (es la misma masa que GND)

  Sensor VCC  ──────────────► D2         (encendido solo al medir)
  Sensor AOUT ──────────────► D1 / A1
  Sensor GND  ──────────────► GND
```

> **Comprueba la polaridad de la batería con un multímetro antes de soldar.** Los colores de los cables de las LiPo baratas no siempre dicen la verdad, y al revés destruyen el cargador de la placa.

### `config.h` de la XIAO

Parte de `config.example.h` como siempre (WiFi, Supabase, `PLANT_ID`) y cambia esto:

```c
#define PIN_SOIL_ADC          1      // D1 / A1
#define PIN_SOIL_POWER        2      // D2: alimenta el sensor solo al medir

#define HAS_DHT22             0
#define HAS_BH1750            0

#define HAS_BATTERY_MONITOR   1
#define PIN_BATTERY_ADC       0      // D0 / A0, punto medio del divisor
#define BATTERY_DIVIDER_RATIO 2.0f   // se ajusta en "Puesta en marcha"
#define BATTERY_CUTOFF_V      3.30f

#define SLEEP_MINUTES         60
```

En Arduino IDE elige la placa **XIAO_ESP32C6** (viene en el mismo paquete *esp32 by Espressif Systems*). No hace falta tocar nada más: el USB serie ya viene activado.

## Alternativa sin soldar la batería: FireBeetle 2 ESP32-E

La **DFRobot FireBeetle 2 ESP32-E** es más grande (~25 × 60 mm) y algo más cara (~9–10 €), pero la LiPo se enchufa a un conector **PH2.0** y el divisor para medir la batería ya viene montado en la placa. Usa el mismo chip que la DevKit del nodo grande.

Dos detalles importantes:

*   **Hay que cortar el pad *Low Power*** de la placa (junto al LED RGB; la [wiki de DFRobot](https://wiki.dfrobot.com/dfr0654/) indica dónde está). Sin cortarlo, el LED gasta ~0,5 mA en deep sleep y la batería dura 20 veces menos. Cortado, la placa duerme con ~23 µA.
*   **Mira la polaridad del conector PH2.0** con el multímetro: muchas LiPo de AliExpress traen el conector con los cables cruzados respecto a lo que espera la placa.

| Desde | Hasta |
|---|---|
| Sensor `VCC` | `D2` (GPIO25) |
| Sensor `AOUT` | `A3` (GPIO35) |
| Sensor `GND` | `GND` |
| LiPo | conector PH2.0 de la placa |

```c
#define PIN_SOIL_ADC          35     // A3
#define PIN_SOIL_POWER        25     // D2
#define HAS_DHT22             0
#define HAS_BH1750            0
#define HAS_BATTERY_MONITOR   1
#define PIN_BATTERY_ADC       34     // A2: divisor integrado de la placa
#define BATTERY_DIVIDER_RATIO 2.0f   // lee bajo: calíbralo sí o sí
#define BATTERY_CUTOFF_V      3.30f
#define SLEEP_MINUTES         60
```

Placa en Arduino IDE: **FireBeetle 2 ESP32-E**. El divisor integrado es de 2 × 1 MΩ y con resistencias tan grandes el ADC lee bastante por debajo de la tensión real, así que el paso de calibración de la batería no es opcional.

## Con las DevKit que ya tienes (solo para probar)

Si quieres probar la idea antes de comprar placas, se puede sacar algo de una DevKit, con dos reglas que no admiten excepción:

1.  **Batería LiFePO4, nunca LiPo/Li-ion.** Una LiFePO4 da 3,2–3,6 V, que es justo el rango del ESP32, y se conecta **directamente al pin `3V3`** saltándose el regulador. Una LiPo cargada da 4,2 V: en el pin `3V3` quema el ESP32, y por `5V`/`VIN` el AMS1117 se come la batería.
2.  **Desuelda o corta el LED de encendido.**

> ⚠️ Con la batería en `3V3`, **desconéctala antes de enchufar el USB** para flashear: el regulador de la placa y la batería quedarían empujando uno contra otro. Y **cárgala siempre fuera de la placa**: al final de la carga una LiFePO4 llega a 3,65 V, por encima del máximo absoluto del ESP32 (3,6 V).

Aun así el chip USB-serie sigue consumiendo, así que el nodo duerme con 1–2 mA: una LiFePO4 18650 (~1500 mAh) dura **entre uno y dos meses**. Necesitas además un cargador específico de LiFePO4 (3,6 V; el TP4056 típico es de 4,2 V y no vale) y ajustar el corte en `config.h`:

```c
#define PIN_SOIL_POWER        33     // VCC del sensor a GPIO33
#define HAS_BATTERY_MONITOR   1
#define PIN_BATTERY_ADC       35     // divisor 2 × 220 kΩ entre 3V3 y GND
#define BATTERY_CUTOFF_V      2.95f  // LiFePO4
```

## Cuánto dura la batería

El consumo tiene dos partes: lo que gasta **durmiendo** (fijo, las 24 horas) y lo que gasta **cada vez que despierta** (mide, conecta al WiFi, publica por HTTPS). Con una placa buena manda la segunda.

Estimación para una XIAO ESP32-C6 con LiPo de 1000 mAh (contando ~800 mAh útiles hasta el corte y con el envejecimiento de la celda):

| `SLEEP_MINUTES` | Consumo diario aprox. | Duración aprox. |
|---|---|---|
| 30 | ~5 mAh | ~5 meses |
| **60** | **~3 mAh** | **~8 meses** |
| 120 | ~2 mAh | ~1 año |

Son cifras orientativas: la cobertura WiFi manda. Un nodo junto al router conecta en menos de un segundo; uno en la otra punta de la casa puede tardar el triple y gastar el triple.

Para calcular la tuya, el firmware imprime al final de cada ciclo cuánto ha estado despierto:

```text
[sleep] despierto 2850 ms; durmiendo 60 minutos
```

Cada ciclo gasta aproximadamente `ms despierto × 100 mA ÷ 3 600 000` mAh (unos 0,08 mAh con 2850 ms). Multiplica por los ciclos al día (24 con 60 minutos) y súmale ~0,8 mAh del reposo.

**Tres cosas que alargan la batería, de más a menos efecto:**

1.  `SLEEP_MINUTES` a 60 o más. Una maceta no se seca en una hora.
2.  **IP fija** (`USE_STATIC_IP 1` en `config.h`): se salta el DHCP, que se repite entero tras cada deep sleep.
3.  Poner el nodo donde tenga buena cobertura WiFi.

El firmware ya se encarga del resto: recuerda el canal y el punto de acceso del router entre ciclos (no escanea la red cada vez) y no espera los 2 s de arranque del DHT22 si no está montado.

## Puesta en marcha

1.  **Da de alta la planta** en Supabase como cualquier otra ([guía 03, paso 1.3](03-puesta-en-marcha.md#1-backend-en-supabase-una-sola-vez)) y copia su UUID a `PLANT_ID`.
2.  **Actualiza el esquema** si tu base de datos es anterior a los nodos a batería: vuelve a ejecutar [`supabase/schema.sql`](../supabase/schema.sql) entero en el SQL Editor. Es idempotente y añade la columna `battery_v` y el aviso de batería baja sin tocar tus datos.
3.  **Flashea** con la placa conectada por USB (con la batería puesta o sin ella, da igual) y abre el monitor serie a 115200 baudios. Deberías ver:

    ```text
    [plantpulse] despierto, empezando ciclo de medida
    [bateria] 4.08 V
    [suelo] raw=2874 humedad=14.9%
    [wifi] conectando a MiRedWifi
    [wifi] conectado en 1874 ms, ip 192.168.1.93
    [http] POST https://xxxx.supabase.co/rest/v1/readings
    [http] 201: lectura registrada
    [sleep] despierto 4210 ms; durmiendo 60 minutos
    ```

    Desde el segundo ciclo, la conexión pasa a `[wifi] conexion rapida a MiRedWifi (canal 6)` y tarda bastante menos.

    > En la XIAO el puerto serie **desaparece mientras la placa duerme** (el USB va dentro del propio chip). Es normal: pulsa `RESET` y vuelve a abrir el monitor para ver el siguiente ciclo.

4.  **Calibra el sensor de suelo otra vez**, con este montaje. Alimentado desde un GPIO el sensor recibe una tensión algo distinta que desde `3V3`, así que los `SOIL_RAW_AIR` / `SOIL_RAW_WATER` del nodo grande no valen. El procedimiento es el de siempre ([guía 02](02-montaje-y-cableado.md#calibración-del-sensor-de-suelo)).
5.  **Calibra la lectura de la batería.** Mide con un multímetro la tensión en los bornes de la batería y compárala con la línea `[bateria]` del monitor serie:

    ```text
    BATTERY_DIVIDER_RATIO nuevo = BATTERY_DIVIDER_RATIO actual × tensión del multímetro ÷ tensión del serie
    ```

    Ejemplo: multímetro 4,05 V, serie 3,86 V, ratio 2,0 → `2.0 × 4.05 ÷ 3.86 = 2.10`. Vuelve a flashear con el valor nuevo.
6.  **Activa el aviso de batería baja** para esa planta (viene desactivado porque cada química de batería necesita un umbral distinto):

    ```sql
    update public.plants
    set battery_low_v         = 3.5,   -- LiPo: ~10–15 % restante. LiFePO4: 3.1
        offline_after_minutes = 180    -- 3 ciclos de 60 min sin publicar
    where name = 'Pilea';
    ```

    Con 3,5 V en una LiPo quedan semanas de margen hasta el corte de 3,3 V. Si usas `SLEEP_MINUTES 120`, sube `offline_after_minutes` a 360.

## Cargar la batería

Enchufa la placa a cualquier cargador USB-C con la batería conectada. La XIAO carga a unos 100 mA, así que una LiPo de 1000 mAh tarda **unas 10–12 horas** en llenarse; el nodo sigue midiendo y publicando mientras tanto.

El aviso de Telegram se cierra solo cuando la batería supera el umbral con 0,2 V de margen, es decir, cuando de verdad la has recargado: el pequeño rebote de tensión que tiene una celda al descansar no lo cierra.

**Qué pasa si no la cargas a tiempo:** cuando la batería baja de `BATTERY_CUTOFF_V`, el nodo deja de encender el WiFi y se despierta solo cada 12 horas para comprobar la tensión, sin gastar casi nada. Te llegará el aviso de "el nodo no publica". En cuanto la recargues volverá a publicar solo en menos de 12 horas, o al momento si pulsas `RESET`.

## Colocación

*   **La placa y la batería, fuera de la tierra y a salvo del riego:** una cajita pequeña pegada al exterior de la maceta, con un agujero para los cables del sensor.
*   **Nada de LiPo al sol directo** en el alféizar de una ventana: el calor las degrada rápido y, en casos extremos, las hincha.
*   El sensor de suelo se clava igual que en el nodo grande: hasta la línea marcada, sin enterrar la electrónica.

## Problemas típicos

| Síntoma | Causa y arreglo |
|---|---|
| `[bateria] 0.00 V` (o muy baja) y el nodo se duerme 12 h | El divisor no llega a `PIN_BATTERY_ADC` o está en otro pin. Revisa las soldaduras y el pin del `config.h` |
| `[bateria] por debajo del corte` nada más flashear, con la batería llena | Falta calibrar `BATTERY_DIVIDER_RATIO` (paso 5): la lectura sale baja. Típico en la FireBeetle |
| La humedad no cambia al pasar el sensor del aire al agua | El `VCC` del sensor no está en `PIN_SOIL_POWER`, o el sensor tiene el defecto de fábrica de algunos clones (resistencia de descarga sin conectar a masa), que con alimentación conmutada se nota mucho: prueba otra unidad |
| El log muestra `reinicio por brownout` | La batería no aguanta el pico del WiFi: está casi vacía, es de muy poca capacidad o los cables son demasiado finos. Cárgala |
| Siempre sale `la cache no vale` | El router cambia de canal solo (canal automático). Fija el canal en el router o ignóralo: solo cuesta unos segundos por ciclo |
| El monitor serie de la XIAO no muestra nada | Está durmiendo: pulsa `RESET` y abre el monitor enseguida |
| La batería dura mucho menos de lo estimado | Mira `[sleep] despierto ... ms`: si pasa de 6–8 s, el nodo tiene mala cobertura o está reintentando el POST. Si es corto, revisa que `PIN_SOIL_POWER` no esté a `-1` (sensor siempre encendido) |

**Volver a:** [01 · Lista de compra](01-lista-de-compra.md) · [04 · Notificaciones por Telegram](04-notificaciones-telegram.md)
