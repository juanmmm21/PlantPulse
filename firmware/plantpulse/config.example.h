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

// --- Sensores opcionales ----------------------------------------------------
// Pon a 0 el que no tengas montado y el firmware ni lo intentará leer
// (enviará null en esos campos).
#define HAS_DHT22  1
#define HAS_BH1750 1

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
#define SLEEP_MINUTES 30
