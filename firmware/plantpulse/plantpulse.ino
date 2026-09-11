// PlantPulse - nodo de sensores sobre ESP32.
//
// Ciclo de vida: el chip despierta, mide (humedad del suelo + sensores
// ambientales opcionales + batería si la hay), publica la lectura en Supabase
// por HTTPS y entra en deep sleep. Todo ocurre en setup(); loop() queda vacío
// porque el deep sleep reinicia el chip y cada ciclo vuelve a empezar desde
// cero.
//
// El mismo sketch sirve para el nodo enchufado (DevKit con todos los sensores)
// y para los nodos a batería (solo sensor de suelo): la diferencia está entera
// en config.h. Guías: docs/03-puesta-en-marcha.md y docs/05-nodos-a-bateria.md.
//
// Librerías necesarias (Arduino IDE → Library Manager), solo si activas el
// sensor correspondiente en config.h:
//   - "DHT sensor library" (Adafruit) + "Adafruit Unified Sensor"
//   - "BH1750" (Christopher Laws)

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <esp_system.h>
#include <driver/gpio.h>
#include "config.h"

// Valores por defecto de las opciones que se añadieron después de la primera
// versión: así un config.h antiguo sigue compilando igual que antes (nodo
// enchufado, sensor siempre alimentado, sin batería y con DHCP).
#ifndef PIN_SOIL_POWER
#define PIN_SOIL_POWER -1
#endif
#ifndef HAS_BATTERY_MONITOR
#define HAS_BATTERY_MONITOR 0
#endif
#ifndef USE_STATIC_IP
#define USE_STATIC_IP 0
#endif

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
// El sensor capacitivo filtra su salida con un RC: recién alimentado tarda unos
// cientos de ms en estabilizarse y las primeras muestras salen bajas.
constexpr unsigned long kSoilPowerSettleMs = 500UL;
constexpr int kBatterySamples = 8;
constexpr int kDhtMaxRetries = 3;
constexpr int kHttpMaxRetries = 3;
constexpr unsigned long kHttpTimeoutMs = 15000UL;
// Con canal y BSSID conocidos la asociación tarda menos de un segundo; si en
// este margen no ha conectado es que el router cambió de canal o de equipo.
constexpr unsigned long kWifiFastConnectTimeoutMs = 5000UL;
// Con la batería por debajo del corte se duerme mucho más: el nodo casi no
// gasta y, en cuanto se recargue, vuelve a publicar solo sin tocar nada.
constexpr int kLowBatterySleepMinutes = 12 * 60;

struct SensorReport {
  int soilRaw = 0;
  float soilPct = 0.0f;
  bool hasAir = false;
  float airTempC = 0.0f;
  float airHumidityPct = 0.0f;
  bool hasLight = false;
  float lightLux = 0.0f;
  bool hasBattery = false;
  float batteryV = 0.0f;
};

// Canal y BSSID del último punto de acceso al que se conectó el nodo. Viven en
// la RAM del RTC, que sobrevive al deep sleep (no a un corte de corriente): así
// cada ciclo se salta el escaneo de canales, que es lo que más alarga el rato
// con la radio encendida.
constexpr uint32_t kWifiCacheMagic = 0x504C5031UL;  // "PLP1"
struct WifiCache {
  uint32_t magic;
  int32_t channel;
  uint8_t bssid[6];
};
RTC_DATA_ATTR WifiCache wifiCache = {0, 0, {0, 0, 0, 0, 0, 0}};

#if HAS_DHT22
DHT dht(PIN_DHT, DHT22);
#endif
#if HAS_BH1750
BH1750 lightMeter;
#endif

#if PIN_SOIL_POWER >= 0
void setSoilPower(bool on) {
  if (!on) {
    digitalWrite(PIN_SOIL_POWER, LOW);
    return;
  }
  pinMode(PIN_SOIL_POWER, OUTPUT);
  // Fuerza máxima del pin (~40 mA): con la de por defecto la tensión cae bajo
  // los ~5 mA del sensor y la lectura pasa a depender de cuánto cae.
  const esp_err_t err =
      gpio_set_drive_capability(static_cast<gpio_num_t>(PIN_SOIL_POWER), GPIO_DRIVE_CAP_3);
  if (err != ESP_OK) {
    Serial.printf("[suelo] no se pudo subir la fuerza del pin %d: %s\n", PIN_SOIL_POWER,
                  esp_err_to_name(err));
  }
  digitalWrite(PIN_SOIL_POWER, HIGH);
  delay(kSoilPowerSettleMs);
}
#endif

int readSoilRaw() {
#if PIN_SOIL_POWER >= 0
  setSoilPower(true);
#endif
  long sum = 0;
  for (int i = 0; i < kSoilSamples; i++) {
    sum += analogRead(PIN_SOIL_ADC);
    delay(20);
  }
#if PIN_SOIL_POWER >= 0
  setSoilPower(false);
#endif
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

#if HAS_BATTERY_MONITOR
// Deshace el divisor resistivo: el ADC solo ve una fracción de la tensión real.
float adcMillivoltsToBatteryVolts(float adcMillivolts) {
  return adcMillivolts / 1000.0f * BATTERY_DIVIDER_RATIO;
}

// analogReadMilliVolts() aplica la calibración de fábrica del ADC guardada en
// eFuse; con analogRead() a pelo el error ronda los ±100 mV, demasiado para
// distinguir una LiPo llena de una a medias.
float readBatteryVolts() {
  uint32_t sumMillivolts = 0;
  for (int i = 0; i < kBatterySamples; i++) {
    sumMillivolts += analogReadMilliVolts(PIN_BATTERY_ADC);
    delay(5);
  }
  return adcMillivoltsToBatteryVolts(static_cast<float>(sumMillivolts) /
                                     static_cast<float>(kBatterySamples));
}
#endif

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

void collectReadings(SensorReport &report) {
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
}

void applyStaticIp() {
#if USE_STATIC_IP
  // Con IP fija el nodo se ahorra el intercambio DHCP, que tras cada deep sleep
  // se repite entero porque el chip no recuerda la concesión anterior.
  if (!WiFi.config(IPAddress(STATIC_IP), IPAddress(STATIC_GATEWAY), IPAddress(STATIC_SUBNET),
                   IPAddress(STATIC_DNS))) {
    Serial.println("[wifi] no se pudo aplicar la ip fija; se sigue con dhcp");
  }
#endif
}

bool waitForWiFi(unsigned long timeoutMs) {
  const unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED) {
    if (millis() - start > timeoutMs) {
      return false;
    }
    delay(50);
  }
  Serial.printf("[wifi] conectado en %lu ms, ip %s\n", millis() - start,
                WiFi.localIP().toString().c_str());
  return true;
}

void rememberAccessPoint() {
  const uint8_t *bssid = WiFi.BSSID();
  if (bssid == nullptr) {
    Serial.println("[wifi] sin bssid tras conectar; no se guarda la cache");
    return;
  }
  wifiCache.channel = WiFi.channel();
  memcpy(wifiCache.bssid, bssid, sizeof(wifiCache.bssid));
  wifiCache.magic = kWifiCacheMagic;
}

bool connectWiFi() {
  // Sin esto, cada WiFi.begin() reescribe las credenciales en la flash: tiempo
  // perdido en cada ciclo y desgaste sin ningún beneficio.
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);

  if (wifiCache.magic == kWifiCacheMagic) {
    Serial.printf("[wifi] conexion rapida a %s (canal %d)\n", WIFI_SSID,
                  static_cast<int>(wifiCache.channel));
    applyStaticIp();
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD, wifiCache.channel, wifiCache.bssid);
    if (waitForWiFi(kWifiFastConnectTimeoutMs)) {
      return true;
    }
    Serial.println("[wifi] la cache no vale (canal o router nuevos); busqueda completa");
    wifiCache.magic = 0;
    WiFi.disconnect();
  }

  Serial.printf("[wifi] conectando a %s\n", WIFI_SSID);
  applyStaticIp();
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  if (!waitForWiFi(WIFI_CONNECT_TIMEOUT_MS)) {
    Serial.println("[wifi] timeout: no se pudo conectar");
    return false;
  }
  rememberAccessPoint();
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
  // battery_v solo viaja si el nodo mide batería: así un nodo enchufado con
  // este firmware sigue funcionando contra una base de datos sin esa columna.
  if (r.hasBattery) {
    json += ",\"battery_v\":" + String(r.batteryV, 2);
  }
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

void goToSleep(int minutes) {
  // El tiempo despierto es lo que manda en la duración de la batería: se
  // imprime en cada ciclo para poder medir el efecto de cualquier cambio.
  Serial.printf("[sleep] despierto %lu ms; durmiendo %d minutos\n", millis(), minutes);
  Serial.flush();
  esp_sleep_enable_timer_wakeup(static_cast<uint64_t>(minutes) * 60ULL * 1000000ULL);
  esp_deep_sleep_start();
}

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("\n[plantpulse] despierto, empezando ciclo de medida");

  SensorReport report;

#if HAS_BATTERY_MONITOR
  // La batería se mide lo primero y en reposo: con la radio encendida la
  // tensión se hunde por la resistencia interna y parecería más descargada.
  analogSetPinAttenuation(PIN_BATTERY_ADC, ADC_11db);
  report.batteryV = readBatteryVolts();
  report.hasBattery = true;
  Serial.printf("[bateria] %.2f V\n", report.batteryV);

  // Un reinicio por brownout significa que la batería no aguantó el pico de la
  // radio. Reintentar enseguida entraría en un bucle de arranques que acaba de
  // vaciarla, así que se trata igual que una batería por debajo del corte.
  const bool brownout = esp_reset_reason() == ESP_RST_BROWNOUT;
  if (brownout || report.batteryV < BATTERY_CUTOFF_V) {
    Serial.printf("[bateria] %s: se salta el ciclo para no agotar la celda\n",
                  brownout ? "reinicio por brownout" : "por debajo del corte");
    goToSleep(kLowBatterySleepMinutes);
  }
#endif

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
#if HAS_DHT22
  // El DHT22 necesita ~2 s tras alimentarse antes de dar una lectura fiable.
  // Solo se espera si está montado: en un nodo a batería serían 2 s de CPU
  // encendida por ciclo sin ningún motivo.
  delay(2000);
#endif

  collectReadings(report);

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

  goToSleep(SLEEP_MINUTES);
}

void loop() {
  // Nunca se ejecuta: el deep sleep reinicia el chip y todo pasa en setup().
}
