#pragma once

// PlantPulse - plantilla de configuración del nodo de sensores.
//
// Copia este archivo como `config.h` (en esta misma carpeta) y rellena tus
// valores reales. `config.h` está en el .gitignore y NUNCA se sube al repo.

// --- WiFi -------------------------------------------------------------------
#define WIFI_SSID               "MiRedWifi"
#define WIFI_PASSWORD           "mi-contraseña"
// Tiempo máximo esperando a conectar antes de rendirse y dormir hasta el
// siguiente ciclo (milisegundos).
#define WIFI_CONNECT_TIMEOUT_MS 20000UL

// IP fija (opcional). Ahorra el DHCP, del orden de 1 s de radio por ciclo, lo
// que en un nodo a batería se nota. Elige una IP fuera del rango DHCP de tu
// router para que no se la dé a otro dispositivo. Las direcciones van con
// comas, no con puntos.
#define USE_STATIC_IP  0
#define STATIC_IP      192, 168, 1, 60
#define STATIC_GATEWAY 192, 168, 1, 1
#define STATIC_SUBNET  255, 255, 255, 0
#define STATIC_DNS     1, 1, 1, 1

// --- Supabase ---------------------------------------------------------------
// Project URL y anon key: dashboard de Supabase → Settings → API.
#define SUPABASE_URL      "https://xxxxxxxxxxxx.supabase.co"
#define SUPABASE_ANON_KEY "eyJ..."

// UUID de la planta en la tabla `plants` a la que pertenece este nodo.
// Se obtiene al insertar la planta (ver docs/03-puesta-en-marcha.md).
#define PLANT_ID "00000000-0000-0000-0000-000000000000"

// --- Pines ------------------------------------------------------------------
// Con la placa "ESP32 Dev Module" estos valores no hace falta tocarlos si
// cableas como indica docs/02-montaje-y-cableado.md.
//
// La DevKit de 38 pines ocupa 1 pulgada exacta: montada en protoboard tapa
// toda la fila derecha del header, así que las señales se llevan a pines de
// la columna izquierda. Se evitan los input-only (34/35/36/39, que no pueden
// hacer de DATA ni de I2C), el GPIO12 (strapping MTDI) y D2/D3/CMD (flash).
#define PIN_SOIL_ADC 34  // salida analógica del sensor de humedad del suelo
#define PIN_DHT      27  // pin de datos del DHT22
#define PIN_I2C_SDA  25  // SDA del BH1750
#define PIN_I2C_SCL  26  // SCL del BH1750

// GPIO que alimenta el sensor de suelo SOLO mientras mide (su VCC va a este
// pin en vez de a 3V3). El sensor capacitivo consume ~5 mA en continuo: en un
// nodo enchufado da igual, pero a batería vacía la celda en semanas.
//   -1 → sensor siempre alimentado desde 3V3 (nodo enchufado)
//   Nodos a batería: ver docs/05-nodos-a-bateria.md para el pin de cada placa.
// OJO: la calibración cambia si cambias esto; vuelve a medir aire y agua.
#define PIN_SOIL_POWER -1

// --- Sensores opcionales ----------------------------------------------------
// Pon a 0 el que no tengas montado y el firmware ni lo intentará leer
// (enviará null en esos campos).
#define HAS_DHT22  1
#define HAS_BH1750 1

// --- Batería ----------------------------------------------------------------
// Solo para nodos a batería (docs/05-nodos-a-bateria.md). A 0, el nodo ni mide
// batería ni envía el campo battery_v.
#define HAS_BATTERY_MONITOR 0
// Pin ADC al que llega el punto medio del divisor resistivo de la batería.
// Tiene que ser del ADC1 (en el ESP32 clásico, GPIO32–39): el ADC2 no se puede
// usar a la vez que el WiFi.
#define PIN_BATTERY_ADC 35
// Tensión real de la batería / tensión en el pin. Con dos resistencias iguales
// es 2.0; ajústalo comparando lo que imprime el monitor serie con un multímetro
// en los bornes de la batería (los divisores de 1 MΩ suelen leer algo bajo).
#define BATTERY_DIVIDER_RATIO 2.0f
// Por debajo de esta tensión (medida en reposo) el nodo no enciende la radio y
// duerme 12 h: protege la celda y evita reinicios por brownout en bucle.
//   LiPo / Li-ion 3,7 V → 3.30   ·   LiFePO4 3,2 V → 2.95
#define BATTERY_CUTOFF_V 3.30f

// --- Calibración de humedad del suelo ---------------------------------------
// Valores CRUDOS del ADC medidos con TU sensor (varían entre unidades):
//   SOIL_RAW_AIR   → lectura con el sensor al aire, completamente seco.
//   SOIL_RAW_WATER → lectura con el sensor metido en un vaso de agua.
// Cómo medirlos: docs/02-montaje-y-cableado.md, sección "Calibración".
#define SOIL_RAW_AIR   3200
#define SOIL_RAW_WATER 1400

// --- Ciclo de medida --------------------------------------------------------
// Minutos de deep sleep entre una lectura y la siguiente. La humedad del
// suelo cambia despacio: 30 minutos da sobra de resolución y alarga la vida
// del sensor (medir en continuo lo degrada por electrólisis residual).
// En nodos a batería, 60 minutos casi duplica la autonomía y sigue sobrando
// para una maceta.
#define SLEEP_MINUTES 30
