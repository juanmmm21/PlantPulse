// PlantPulse - nodo de sensores sobre ESP32.
//
// Ciclo de vida: el chip despierta, mide (humedad del suelo + sensores
// ambientales opcionales), publica la lectura en Supabase por HTTPS y entra
// en deep sleep. Todo ocurre en setup(); loop() queda vacío porque el deep
// sleep reinicia el chip y cada ciclo vuelve a empezar desde cero.
//
// Librerías necesarias (Arduino IDE → Library Manager):
//   - "DHT sensor library" (Adafruit) + "Adafruit Unified Sensor"
//   - "BH1750" (Christopher Laws)
// Placa: "ESP32 Dev Module". Guía completa: docs/03-puesta-en-marcha.md.

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include "config.h"

#if HAS_DHT22
#include <DHT.h>
#endif
#if HAS_BH1750
#include <Wire.h>
#include <BH1750.h>
#endif

// Muestras que se promedian por lectura del ADC: la salida del sensor
// capacitivo tiene rizado y una muestra suelta baila ±50 puntos.
constexpr int kSoilSamples = 16;
constexpr int kDhtMaxRetries = 3;
constexpr int kHttpMaxRetries = 3;
constexpr unsigned long kHttpTimeoutMs = 15000UL;

struct SensorReport {
  int soilRaw = 0;
  float soilPct = 0.0f;
  bool hasAir = false;
  float airTempC = 0.0f;
  float airHumidityPct = 0.0f;
  bool hasLight = false;
  float lightLux = 0.0f;
};

#if HAS_DHT22
DHT dht(PIN_DHT, DHT22);
#endif
#if HAS_BH1750
BH1750 lightMeter;
#endif

int readSoilRaw() {
  long sum = 0;
  for (int i = 0; i < kSoilSamples; i++) {
    sum += analogRead(PIN_SOIL_ADC);
    delay(20);
  }
  return static_cast<int>(sum / kSoilSamples);
}

// Convierte el valor crudo del ADC a porcentaje usando la calibración de
// config.h. En estos sensores el valor crudo BAJA cuanto más húmeda está la
// tierra, de ahí que "aire" sea el 0% y "agua" el 100%.
float soilRawToPct(int raw) {
  const float air = static_cast<float>(SOIL_RAW_AIR);
  const float water = static_cast<float>(SOIL_RAW_WATER);
  float pct = (air - static_cast<float>(raw)) / (air - water) * 100.0f;
  if (pct < 0.0f) pct = 0.0f;
  if (pct > 100.0f) pct = 100.0f;
  return pct;
}

#if HAS_DHT22
bool readAir(float &tempC, float &humidityPct) {
  for (int attempt = 1; attempt <= kDhtMaxRetries; attempt++) {
    const float t = dht.readTemperature();
    const float h = dht.readHumidity();
    if (!isnan(t) && !isnan(h)) {
      tempC = t;
      humidityPct = h;
      return true;
    }
    Serial.printf("[dht22] lectura invalida (intento %d/%d)\n", attempt, kDhtMaxRetries);
    // El DHT22 no admite muestrear mas rapido que cada ~2 s.
    delay(2200);
  }
  return false;
}
#endif

#if HAS_BH1750
bool readLight(float &lux) {
  const float value = lightMeter.readLightLevel();
  if (value < 0.0f) {
    Serial.println("[bh1750] lectura invalida");
    return false;
  }
  lux = value;
  return true;
}
#endif

SensorReport collectReadings() {
  SensorReport report;
  report.soilRaw = readSoilRaw();
  report.soilPct = soilRawToPct(report.soilRaw);
  Serial.printf("[suelo] raw=%d humedad=%.1f%%\n", report.soilRaw, report.soilPct);

#if HAS_DHT22
  report.hasAir = readAir(report.airTempC, report.airHumidityPct);
  if (report.hasAir) {
    Serial.printf("[dht22] %.1f C, %.1f%% HR\n", report.airTempC, report.airHumidityPct);
  }
#endif
#if HAS_BH1750
  report.hasLight = readLight(report.lightLux);
  if (report.hasLight) {
    Serial.printf("[bh1750] %.1f lux\n", report.lightLux);
  }
#endif
  return report;
}

bool connectWiFi() {
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.printf("[wifi] conectando a %s", WIFI_SSID);

  const unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED) {
    if (millis() - start > WIFI_CONNECT_TIMEOUT_MS) {
      Serial.println("\n[wifi] timeout: no se pudo conectar");
      return false;
    }
    delay(250);
    Serial.print(".");
  }
  Serial.printf("\n[wifi] conectado, ip %s\n", WiFi.localIP().toString().c_str());
  return true;
}

String buildJsonBody(const SensorReport &r) {
  // El cuerpo es plano y pequeño: se construye a mano y nos ahorramos la
  // dependencia de ArduinoJson.
  String json = "{\"plant_id\":\"" PLANT_ID "\"";
  json += ",\"soil_moisture_pct\":" + String(r.soilPct, 1);
  json += ",\"soil_moisture_raw\":" + String(r.soilRaw);
  json += ",\"air_temp_c\":" + (r.hasAir ? String(r.airTempC, 1) : String("null"));
  json += ",\"air_humidity_pct\":" + (r.hasAir ? String(r.airHumidityPct, 1) : String("null"));
  json += ",\"light_lux\":" + (r.hasLight ? String(r.lightLux, 1) : String("null"));
  json += "}";
  return json;
}

bool postReading(const SensorReport &r) {
  const String body = buildJsonBody(r);
  const String url = String(SUPABASE_URL) + "/rest/v1/readings";
  Serial.printf("[http] POST %s\n[http] body: %s\n", url.c_str(), body.c_str());

  for (int attempt = 1; attempt <= kHttpMaxRetries; attempt++) {
    // setInsecure(): no se valida el certificado del servidor. Compromiso
    // deliberado en un nodo doméstico: fijar la CA obligaría a reflashear
    // todos los nodos cuando Supabase rote de cadena, y lo que viaja son
    // lecturas de humedad de una maceta. El canal sigue yendo cifrado.
    WiFiClientSecure client;
    client.setInsecure();

    HTTPClient http;
    http.setTimeout(kHttpTimeoutMs);
    if (!http.begin(client, url)) {
      Serial.println("[http] begin() fallo: url invalida");
      return false;
    }
    http.addHeader("apikey", SUPABASE_ANON_KEY);
    http.addHeader("Authorization", String("Bearer ") + SUPABASE_ANON_KEY);
    http.addHeader("Content-Type", "application/json");
    http.addHeader("Prefer", "return=minimal");

    const int status = http.POST(body);
    http.end();

    if (status == 201) {
      Serial.println("[http] 201: lectura registrada");
      return true;
    }
    Serial.printf("[http] fallo (intento %d/%d): %s\n", attempt, kHttpMaxRetries,
                  status > 0 ? String(status).c_str() : HTTPClient::errorToString(status).c_str());
    delay(2000UL * attempt);
  }
  return false;
}

void goToSleep() {
  Serial.printf("[sleep] durmiendo %d minutos\n", SLEEP_MINUTES);
  Serial.flush();
  esp_sleep_enable_timer_wakeup(static_cast<uint64_t>(SLEEP_MINUTES) * 60ULL * 1000000ULL);
  esp_deep_sleep_start();
}

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("\n[plantpulse] despierto, empezando ciclo de medida");

  // La salida del sensor capacitivo llega hasta ~3 V: atenuación de 11 dB
  // para cubrir todo el rango del ADC.
  analogSetPinAttenuation(PIN_SOIL_ADC, ADC_11db);
#if HAS_DHT22
  dht.begin();
#endif
#if HAS_BH1750
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL);
  if (!lightMeter.begin(BH1750::ONE_TIME_HIGH_RES_MODE)) {
    Serial.println("[bh1750] no responde en el bus i2c, se enviara null");
  }
#endif
  // El DHT22 necesita ~2 s tras alimentarse antes de dar una lectura fiable.
  delay(2000);

  const SensorReport report = collectReadings();

  if (connectWiFi()) {
    if (!postReading(report)) {
      Serial.println("[plantpulse] no se pudo publicar la lectura; se pierde este ciclo");
    }
    // Cerrar la radio explícitamente antes de dormir: en deep sleep se
    // apagaría igual, pero así el consumo cae ya durante el flush del serial.
    WiFi.disconnect(true);
    WiFi.mode(WIFI_OFF);
  } else {
    Serial.println("[plantpulse] sin wifi este ciclo; se reintenta tras dormir");
  }

  goToSleep();
}

void loop() {
  // Nunca se ejecuta: el deep sleep reinicia el chip y todo pasa en setup().
}
