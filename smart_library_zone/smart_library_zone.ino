// ================================================================
//  SMART LIBRARY ENVIRONMENT MONITOR — ESP32
//  Multi-Zone Edition with Zone Scoring & Email Alert Support
// ================================================================

#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include "DHT.h"

// ================================================================
// ZONE CONFIGURATION
// Each ESP32 reports to a specific zone in the library.
// Set ZONE_ID to match the zone registered in your backend.
//   1 = Zone A - Study Area
//   2 = Zone B - Corner
//   3 = Zone C - Window Area
//   4 = Zone D - Quiet Zone
//   5 = Zone E - Group Area
//   6 = Zone F - Reading Nook
// ================================================================
#define ZONE_ID     1
#define ZONE_NAME   "Zone A - Study Area"

// ================================================================
// WIFI CREDENTIALS
// ================================================================
const char* WIFI_SSID     = "NGA_CODING_LAB";
const char* WIFI_PASSWORD = "NGA@2026!";

// ================================================================
// BACKEND SERVER
// ================================================================
const char* SERVER_URL = "http://192.168.1.130:4000/api/sensor-data";

// ================================================================
// PIN DEFINITIONS
// ================================================================
#define DHTPIN        4
#define DHTTYPE       DHT22
#define MQ_PIN        34   // MQ-135 air quality sensor (analog)
#define RELAY_PIN     26   // Relay for fan (active LOW)
#define SOUND_PIN     35   // Sound sensor (analog)
#define LIGHT_PIN     32   // TEMT6000 light sensor (analog)

// ================================================================
// TIMING
// ================================================================
#define SEND_INTERVAL_MS   10000   // Send data every 10 seconds
#define LCD_CYCLE_MS        4000   // Cycle LCD pages every 4 seconds

// ================================================================
// THRESHOLDS — Comfort Range for Scoring
// The backend uses these same values to score each zone.
// Adjust to match your calibrated sensors.
// ================================================================
const float TEMP_THRESHOLD      = 28.0;   // °C — fan turns ON above this
const int   MQ_THRESHOLD        = 3000;   // ppm — fan turns ON above this

// Zone scoring thresholds (must match backend scoreZone() logic)
const float TEMP_SCORE_MIN      = 20.0;
const float TEMP_SCORE_MAX      = 24.0;
const int   HUMIDITY_SCORE_MIN  = 40;
const int   HUMIDITY_SCORE_MAX  = 60;
const int   AIR_SCORE_MAX       = 1000;   // ppm
const int   SOUND_SCORE_MAX     = 1500;
const int   LIGHT_SCORE_MIN     = 500;
const int   LIGHT_SCORE_MAX     = 3000;

// ================================================================
// LCD (20x4)
// ================================================================
LiquidCrystal_I2C lcd(0x27, 20, 4);

// ================================================================
// DHT SENSOR
// ================================================================
DHT dht(DHTPIN, DHTTYPE);

// ================================================================
// STATE
// ================================================================
unsigned long lastSendTime    = 0;
unsigned long lastLCDCycle    = 0;
int           lcdPage         = 0;   // 0 = env data, 1 = score/advice

// ================================================================
// FUNCTION: getLightCondition
// ================================================================
String getLightCondition(int lightValue) {
  if (lightValue < LIGHT_SCORE_MIN)  return "Too Dark";
  if (lightValue < 1500)             return "Low Light";
  if (lightValue < LIGHT_SCORE_MAX)  return "Good Light";
  return "Too Bright";
}

// ================================================================
// FUNCTION: getSoundCondition
// ================================================================
String getSoundCondition(int soundValue) {
  return (soundValue > SOUND_SCORE_MAX) ? "Noisy" : "Quiet";
}

// ================================================================
// FUNCTION: getStudyAdvice
// ================================================================
String getStudyAdvice(int lightValue, int soundValue, float temp) {
  String lc = getLightCondition(lightValue);
  String sc = getSoundCondition(soundValue);

  if (lc == "Too Dark")   return "Turn ON Lamps";
  if (lc == "Too Bright") return "Reduce Light";
  if (sc == "Noisy")      return "Reduce Noise";
  if (temp > TEMP_THRESHOLD) return "Open Windows";
  if (lc == "Good Light" && sc == "Quiet") return "Good for Study";
  return "Acceptable";
}

// ================================================================
// FUNCTION: scoreZone — mirrors backend logic
// Returns score 0–5 and prints breakdown to Serial
// ================================================================
int scoreZone(float temp, float humidity, int air, int sound, int light) {
  int score = 0;

  Serial.println("  ZONE SCORE BREAKDOWN:");

  bool tOk = (temp >= TEMP_SCORE_MIN && temp <= TEMP_SCORE_MAX);
  score += tOk ? 1 : 0;
  Serial.printf("    Temp   %.1f°C  %s\n", temp, tOk ? "✓" : "✗");

  bool hOk = (humidity >= HUMIDITY_SCORE_MIN && humidity <= HUMIDITY_SCORE_MAX);
  score += hOk ? 1 : 0;
  Serial.printf("    Humid  %.0f%%   %s\n", humidity, hOk ? "✓" : "✗");

  bool aOk = (air <= AIR_SCORE_MAX);
  score += aOk ? 1 : 0;
  Serial.printf("    Air    %d ppm %s\n", air, aOk ? "✓" : "✗");

  bool sOk = (sound <= SOUND_SCORE_MAX);
  score += sOk ? 1 : 0;
  Serial.printf("    Sound  %d     %s\n", sound, sOk ? "✓" : "✗");

  bool lOk = (light >= LIGHT_SCORE_MIN && light <= LIGHT_SCORE_MAX);
  score += lOk ? 1 : 0;
  Serial.printf("    Light  %d     %s\n", light, lOk ? "✓" : "✗");

  return score;
}

// ================================================================
// FUNCTION: getStatusLabel
// ================================================================
String getStatusLabel(int score) {
  if (score >= 4) return "OPTIMAL";
  if (score == 3) return "MODERATE";
  return "POOR";
}

// ================================================================
// FUNCTION: updateLCD
// ================================================================
void updateLCD(float temp, float humidity, int air, int sound,
               int light, bool fanOn, int score, String advice) {
  lcd.clear();

  if (lcdPage == 0) {
    // Page 1: Temp, Humidity, Air, Sound/Light
    lcd.setCursor(0, 0);
    lcd.print("T:");
    lcd.print(temp, 1);
    lcd.print("C H:");
    lcd.print((int)humidity);
    lcd.print("%");

    lcd.setCursor(0, 1);
    lcd.print("Air:");
    lcd.print(air);
    lcd.print(" S:");
    lcd.print(sound);

    lcd.setCursor(0, 2);
    lcd.print("Light:");
    lcd.print(light);
    lcd.print(" Fan:");
    lcd.print(fanOn ? "ON" : "OFF");

    lcd.setCursor(0, 3);
    String zoneLine = "Zone" + String(ZONE_ID) + " " + ZONE_NAME;
    if (zoneLine.length() > 20) zoneLine = zoneLine.substring(0, 20);
    lcd.print(zoneLine);

  } else {
    // Page 2: Zone score & study advice
    lcd.setCursor(0, 0);
    lcd.print("Zone Score: ");
    lcd.print(score);
    lcd.print("/5");

    lcd.setCursor(0, 1);
    lcd.print("Status: ");
    lcd.print(getStatusLabel(score));

    lcd.setCursor(0, 2);
    lcd.print("Advice:");

    lcd.setCursor(0, 3);
    String a = advice;
    if (a.length() > 20) a = a.substring(0, 20);
    lcd.print(a);
  }
}

// ================================================================
// FUNCTION: sendToServer
// ================================================================
void sendToServer(float temp, float humidity, int air, int sound,
                  int light, bool fanOn, String soundCond,
                  String lightCond, String advice) {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[HTTP] WiFi not connected — skipping send");
    return;
  }

  HTTPClient http;
  http.begin(SERVER_URL);
  http.addHeader("Content-Type", "application/json");
  http.setTimeout(8000);

  // Build JSON payload
  StaticJsonDocument<512> doc;
  doc["zone_id"]         = ZONE_ID;
  doc["temperature"]     = round(temp * 100.0) / 100.0;
  doc["humidity"]        = round(humidity * 100.0) / 100.0;
  doc["air_quality"]     = air;
  doc["sound_level"]     = sound;
  doc["sound_condition"] = soundCond;
  doc["light_level"]     = light;
  doc["light_condition"] = lightCond;
  doc["fan_status"]      = fanOn;
  doc["study_advice"]    = advice;

  String payload;
  serializeJson(doc, payload);

  Serial.println("[HTTP] Sending payload:");
  Serial.println(payload);

  int code = http.POST(payload);

  if (code > 0) {
    String resp = http.getString();
    Serial.printf("[HTTP] Response %d: %s\n", code, resp.c_str());
  } else {
    Serial.printf("[HTTP] Error: %s\n", http.errorToString(code).c_str());
  }

  http.end();
}

// ================================================================
// SETUP
// ================================================================
void setup() {
  Serial.begin(115200);
  delay(100);

  // Relay pin — fan starts OFF (active LOW relay: HIGH = OFF)
  pinMode(RELAY_PIN, OUTPUT);
  digitalWrite(RELAY_PIN, HIGH);

  // DHT sensor
  dht.begin();

  // LCD init
  lcd.init();
  lcd.backlight();
  lcd.setCursor(0, 0);
  lcd.print("SMART LIBRARY SYS");
  lcd.setCursor(0, 1);
  lcd.print("Zone " + String(ZONE_ID) + ": " + String(ZONE_NAME).substring(0, 14));
  lcd.setCursor(0, 2);
  lcd.print("Starting...");
  delay(2000);

  // WiFi
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print("Connecting WiFi...");

  Serial.print("[WiFi] Connecting");
  int tries = 0;
  while (WiFi.status() != WL_CONNECTED && tries < 30) {
    delay(500);
    Serial.print(".");
    tries++;
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("\n[WiFi] Connected!");
    Serial.print("[WiFi] IP: ");
    Serial.println(WiFi.localIP());

    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print("WiFi Connected!");
    lcd.setCursor(0, 1);
    lcd.print(WiFi.localIP());
    lcd.setCursor(0, 2);
    lcd.print("Zone: " + String(ZONE_NAME).substring(0, 14));
  } else {
    Serial.println("\n[WiFi] FAILED — continuing offline");
    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print("WiFi FAILED");
    lcd.setCursor(0, 1);
    lcd.print("Offline mode...");
  }

  delay(2000);
  lastSendTime = millis();
  lastLCDCycle = millis();
}

// ================================================================
// LOOP
// ================================================================
void loop() {
  unsigned long now = millis();

  // ── Read Sensors ──
  float temperature = dht.readTemperature();
  float humidity    = dht.readHumidity();
  int   airQuality  = analogRead(MQ_PIN);
  int   soundLevel  = analogRead(SOUND_PIN);
  int   lightLevel  = analogRead(LIGHT_PIN);

  // Guard against bad DHT reading
  if (isnan(temperature) || isnan(humidity)) {
    Serial.println("[DHT] Read failed — retrying in 5s");
    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print("DHT Read Error!");
    lcd.setCursor(0, 1);
    lcd.print("Check wiring...");
    delay(5000);
    return;
  }

  // ── Derived Conditions ──
  String lightCond  = getLightCondition(lightLevel);
  String soundCond  = getSoundCondition(soundLevel);
  String advice     = getStudyAdvice(lightLevel, soundLevel, temperature);

  // ── Fan Control (auto) ──
  bool fanOn = (temperature > TEMP_THRESHOLD || airQuality > MQ_THRESHOLD);
  digitalWrite(RELAY_PIN, fanOn ? LOW : HIGH);

  // ── Zone Scoring ──
  int score = scoreZone(temperature, humidity, airQuality, soundLevel, lightLevel);
  String statusLabel = getStatusLabel(score);

  // ── Serial Monitor ──
  Serial.println("================================");
  Serial.printf("  ZONE %d — %s\n", ZONE_ID, ZONE_NAME);
  Serial.println("================================");
  Serial.printf("  Temperature:  %.2f °C\n", temperature);
  Serial.printf("  Humidity:     %.2f %%\n", humidity);
  Serial.printf("  Air Quality:  %d ppm\n", airQuality);
  Serial.printf("  Sound Level:  %d   [%s]\n", soundLevel, soundCond.c_str());
  Serial.printf("  Light Level:  %d   [%s]\n", lightLevel, lightCond.c_str());
  Serial.printf("  Fan:          %s\n", fanOn ? "ON" : "OFF");
  Serial.printf("  Zone Score:   %d/5\n", score);
  Serial.printf("  Status:       %s\n", statusLabel.c_str());
  Serial.printf("  Advice:       %s\n", advice.c_str());
  Serial.println("================================");

  // ── LCD Cycling ──
  if (now - lastLCDCycle >= LCD_CYCLE_MS) {
    lcdPage = (lcdPage + 1) % 2;
    lastLCDCycle = now;
  }
  updateLCD(temperature, humidity, airQuality, soundLevel, lightLevel, fanOn, score, advice);

  // ── Send to Backend ──
  if (now - lastSendTime >= SEND_INTERVAL_MS) {
    lastSendTime = now;
    sendToServer(temperature, humidity, airQuality, soundLevel, lightLevel,
                 fanOn, soundCond, lightCond, advice);
  }

  delay(500);
}
