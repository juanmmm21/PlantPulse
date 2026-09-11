# 03 · Puesta en marcha

De cero a ver lecturas de tu planta en la nube. Son tres bloques: crear el backend (Supabase), flashear el ESP32 y comprobar que llegan datos.

## 1. Backend en Supabase (una sola vez)

Supabase es una base de datos PostgreSQL gestionada con API REST incluida. El plan gratuito sobra para esto y no hay que mantener ningún servidor.

1.  Crea cuenta en [supabase.com](https://supabase.com) y pulsa **New project**. Nombre `plantpulse`, región `West EU`, y guarda la contraseña de la base de datos donde no la pierdas.
2.  En el menú lateral, abre **SQL Editor** → **New query**, pega el contenido completo de [`supabase/schema.sql`](../supabase/schema.sql) y pulsa **Run**. Eso crea las tablas (`plants`, `readings`), la vista `latest_readings` y las políticas de seguridad.
3.  Da de alta tu primera planta. En el mismo SQL Editor ejecuta (cambiando los datos por los tuyos):

    ```sql
    insert into plants (name, species, location, moisture_min_pct, moisture_max_pct)
    values ('Ficus del salón', 'Ficus lyrata', 'Salón', 30, 70)
    returning id;
    ```

    **Copia el `id` que devuelve** (un UUID): es el identificador que grabarás en el firmware del nodo de esa planta. Los umbrales significan: por debajo del 30% de humedad la app avisará de que necesita agua.
4.  Ve a **Settings → API** y copia dos cosas: la **Project URL** (`https://xxxx.supabase.co`) y la clave **anon public**.

## 2. Preparar el entorno de flasheo (una sola vez)

1.  Instala [Arduino IDE 2](https://www.arduino.cc/en/software).
2.  Añade el soporte de ESP32: **Settings → Additional boards manager URLs** y pega:

    ```text
    https://espressif.github.io/arduino-esp32/package_esp32_index.json
    ```

    Después, en **Boards Manager** (icono de placa, barra lateral), busca `esp32` e instala **"esp32 by Espressif Systems"**.
3.  En **Library Manager** (icono de libros), instala:
    *   **DHT sensor library** (de Adafruit — acepta instalar también su dependencia *Adafruit Unified Sensor*).
    *   **BH1750** (de Christopher Laws).
4.  Solo macOS: si al conectar el ESP32 no aparece ningún puerto, la placa usa un chip serie CP210x o CH340 y necesita su driver ([CP210x](https://www.silabs.com/developer-tools/usb-to-uart-bridge-vcp-drivers), [CH340](https://github.com/WCHSoftGroup/ch34xser_macos)). Las placas recientes suelen funcionar sin nada.

## 3. Configurar y flashear el nodo

1.  Abre `firmware/plantpulse/plantpulse.ino` en Arduino IDE.
2.  En la misma carpeta, copia `config.example.h` como `config.h` y rellena: WiFi (**red de 2,4 GHz** — el ESP32 no ve las de 5 GHz), la URL y anon key de Supabase del paso 1.4, y el UUID de la planta del paso 1.3. Si no has montado el DHT22 o el BH1750, pon su `HAS_...` a `0`.
3.  Conecta el ESP32 por USB. En el desplegable de arriba elige la placa **ESP32 Dev Module** y el puerto que haya aparecido (`/dev/cu.usbserial-...` en macOS).
4.  Pulsa **Upload** (flecha →). Si se queda clavado en `Connecting........_____`, mantén pulsado el botón **BOOT** de la placa hasta que empiece a escribir.

## 4. Comprobar que funciona

1.  Abre el **Serial Monitor** (lupa arriba a la derecha) a **115200 baudios** y pulsa el botón **EN/RST** de la placa. Deberías ver el ciclo completo:

    ```text
    [plantpulse] despierto, empezando ciclo de medida
    [suelo] raw=2913 humedad=12.3%
    [dht22] 24.1 C, 51.2% HR
    [bh1750] 342.5 lux
    [wifi] conectando a MiRedWifi
    [wifi] conectado en 2140 ms, ip 192.168.1.87
    [http] POST https://xxxx.supabase.co/rest/v1/readings
    [http] 201: lectura registrada
    [sleep] despierto 7930 ms; durmiendo 30 minutos
    ```

    En los ciclos siguientes (los que empiezan al despertar del deep sleep, no tras pulsar el botón) la conexión sale como `[wifi] conexion rapida a MiRedWifi (canal 6)`: el nodo recuerda el canal y el router de la vez anterior y se ahorra buscar la red.

2.  En Supabase, abre **Table Editor → readings**: tiene que haber una fila nueva con tus valores.
3.  Haz ahora la **calibración** del sensor de suelo ([guía 02, última sección](02-montaje-y-cableado.md#calibración-del-sensor-de-suelo)) y vuelve a subir el firmware con tus dos valores.
4.  Listo: coloca el nodo en la maceta ([guía 02](02-montaje-y-cableado.md)), enchúfalo a un cargador USB y olvídate. Cada 30 minutos se despertará, medirá y subirá la lectura.

## Problemas típicos

| Síntoma | Causa y arreglo |
|---|---|
| `[wifi] timeout` | SSID/contraseña mal, o la red es de 5 GHz. El ESP32 solo se conecta a 2,4 GHz. |
| `[http]` devuelve `401` | La anon key está mal copiada (es larguísima — cópiala entera). |
| `[http]` devuelve `404` | La URL del proyecto está mal, o no ejecutaste `schema.sql`. |
| `[http]` devuelve `409` o `23503` en el cuerpo | El `PLANT_ID` de `config.h` no existe en la tabla `plants`. |
| `[dht22] lectura invalida` siempre | Cable de datos en otro GPIO distinto del configurado, o VCC/GND cruzados. |
| Humedad clavada en 0% o 100% | Falta calibrar: los valores `SOIL_RAW_*` de `config.h` no son los de tu sensor. |
| No aparece el puerto serie | Falta el driver USB-serie (paso 2.4) o el cable es solo de carga: usa un cable de **datos**. |

## Añadir más plantas

Por cada nodo nuevo: inserta otra fila en `plants` (paso 1.3), copia su UUID al `config.h` de ese nodo y flashéalo. Todos los nodos comparten el mismo proyecto de Supabase.

Para las macetas sin enchufe cerca, los nodos a batería (placa, sensor de suelo y una LiPo pequeña) tienen su propia guía: [05 · Nodos inalámbricos a batería](05-nodos-a-bateria.md).

**Siguiente paso:** [04 · Notificaciones por Telegram](04-notificaciones-telegram.md), para que el móvil te avise cuando una planta necesite agua en vez de tener que mirar tú la base de datos.
