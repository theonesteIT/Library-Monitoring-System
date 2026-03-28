// ================================================================
//  SMART LIBRARY ENVIRONMENT MONITOR — ESP32
//  Multi-Zone Edition with Zone Scoring & Email Alert Support
//  FIXED: zone_id sent as string to match backend VARCHAR(50)
// ================================================================

#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include "DHT.h"

// ================================================================
// ZONE CONFIGURATION
// Set ZONE_ID_STR to match the zone_id string in your database.
// These match the default zones seeded by the backend:
//   "zone-a"  →  Zone A - Study Area
//   "zone-b"  →  Zone B - Corner
//   "zone-c"  →  Zone C - Window Area
//   "zone-d"  →  Zone D - Quiet Zone
//   "zone-e"  →  Zone E - Group Area
//   "zone-f"  →  Zone F - Reading Nook
//
// ⚠️  IMPORTANT: This string MUST match the zone_id column in the
//     zones table exactly. The old integer ZONE_ID (1,2,3…) caused
//     the "zone_id and name are required" error because the backend
//     expects a VARCHAR string like "zone-a", not a number.
// ================================================================
#define ZONE_ID_STR   "zone-a"
#define ZONE_NAME     "Zone A - Study Area"

// ================================================================
// WIFI CREDENTIALS
// ================================================================
const char* WIFI_SSID     = "NGA_CODING_LAB";
const char* WIFI_PASSWORD = "NGA@2026!";

// ================================================================
// BACKEND SERVER
// Point to your Node.js server IP and port.
// ================================================================
const char* SERVER_URL = "http://192.168.1.130:4000/api/sensor-data";

// ================================================================
// PIN DEFINITIONS
// ================================================================
#define DHTPIN        4
#define DHTTYPE       DHT22
#define MQ_PIN        34    // MQ-135 air quality sensor (analog)
#define RELAY_PIN     26    // Relay for fan (active LOW)
#define SOUND_PIN     35    // Sound sensor (analog)
#define LIGHT_PIN     32    // TEMT6000 light sensor (analog)

// ================================================================
// TIMING
// ================================================================
#define SEND_INTERVAL_MS   10000   // Send data every 10 seconds
#define LCD_CYCLE_MS        4000   // Cycle LCD pages every 4 seconds

// ================================================================
// THRESHOLDS — Fan auto-control
// ================================================================
const float TEMP_THRESHOLD   = 28.0;   // °C  — fan ON above this
const int   MQ_THRESHOLD     = 3000;   // ppm — fan ON above this

// ================================================================
// ZONE SCORING THRESHOLDS (mirrors backend scoreZone() exactly)
// ================================================================
const float TEMP_SCORE_MIN      = 20.0;
const float TEMP_SCORE_MAX      = 24.0;
const int   HUMIDITY_SCORE_MIN  = 40;
const int   HUMIDITY_SCORE_MAX  = 60;
const int   AIR_SCORE_MAX       = 1000;
const int   SOUND_SCORE_MAX     = 1500;
const int   LIGHT_SCORE_MIN     = 500;
const int   LIGHT_SCORE_MAX     = 3000;

// ================================================================
// LCD (20×4, I2C address 0x27)
// ================================================================
LiquidCrystal_I2C lcd(0x27, 20, 4);

// ================================================================
// DHT SENSOR
// ================================================================
DHT dht(DHTPIN, DHTTYPE);

// ================================================================
// STATE
// ================================================================
unsigned long lastSendTime = 0;
unsigned long lastLCDCycle = 0;
int           lcdPage      = 0;   // 0 = sensor data, 1 = score/advice

// ================================================================
// HELPERS
// ================================================================

String getLightCondition(int v) {
  if (v < LIGHT_SCORE_MIN)  return "Too Dark";
  if (v < 1500)             return "Low Light";
  if (v <= LIGHT_SCORE_MAX) return "Good Light";
  return "Too Bright";
}

String getSoundCondition(int v) {
  return (v > SOUND_SCORE_MAX) ? "Noisy" : "Quiet";
}

String getStudyAdvice(int light, int sound, float temp) {
  String lc = getLightCondition(light);
  String sc = getSoundCondition(sound);
  if (lc == "Too Dark")                      return "Turn ON Lamps";
  if (lc == "Too Bright")                    return "Reduce Light";
  if (sc == "Noisy")                         return "Reduce Noise";
  if (temp > TEMP_THRESHOLD)                 return "Open Windows";
  if (lc == "Good Light" && sc == "Quiet")   return "Good for Study";
  return "Acceptable";
}

// Score zone 0–5, mirrors server-side scoreZone()
int scoreZone(float temp, float hum, int air, int sound, int light) {
  int score = 0;

  Serial.println("  ZONE SCORE BREAKDOWN:");

  bool tOk = (temp  >= TEMP_SCORE_MIN     && temp  <= TEMP_SCORE_MAX);
  bool hOk = (hum   >= HUMIDITY_SCORE_MIN && hum   <= HUMIDITY_SCORE_MAX);
  bool aOk = (air   <= AIR_SCORE_MAX);
  bool sOk = (sound <= SOUND_SCORE_MAX);
  bool lOk = (light >= LIGHT_SCORE_MIN    && light <= LIGHT_SCORE_MAX);

  score += tOk ? 1 : 0;
  score += hOk ? 1 : 0;
  score += aOk ? 1 : 0;
  score += sOk ? 1 : 0;
  score += lOk ? 1 : 0;

  Serial.printf("    Temp   %.1f°C   %s\n", temp,  tOk ? "OK" : "FAIL");
  Serial.printf("    Humid  %.0f%%    %s\n", hum,   hOk ? "OK" : "FAIL");
  Serial.printf("    Air    %d ppm  %s\n",   air,   aOk ? "OK" : "FAIL");
  Serial.printf("    Sound  %d      %s\n",   sound, sOk ? "OK" : "FAIL");
  Serial.printf("    Light  %d      %s\n",   light, lOk ? "OK" : "FAIL");

  return score;
}

String getStatusLabel(int score) {
  if (score >= 4) return "OPTIMAL";
  if (score == 3) return "MODERATE";
  return "POOR";
}

// ================================================================
// LCD UPDATE
// ================================================================
void updateLCD(float temp, float hum, int air, int sound,
               int light, bool fanOn, int score, String advice) {
  lcd.clear();

  if (lcdPage == 0) {
    // ── Page 0: Live sensor readings ──
    // Row 0: T:25.3C  H:55%
    lcd.setCursor(0, 0);
    lcd.print("T:");
    lcd.print(temp, 1);
    lcd.print("C  H:");
    lcd.print((int)hum);
    lcd.print("%");

    // Row 1: Air:850  S:320
    lcd.setCursor(0, 1);
    lcd.print("Air:");
    lcd.print(air);
    lcd.print("  S:");
    lcd.print(sound);

    // Row 2: L:1200  Fan:ON
    lcd.setCursor(0, 2);
    lcd.print("L:");
    lcd.print(light);
    lcd.print("  Fan:");
    lcd.print(fanOn ? "ON " : "OFF");

    // Row 3: Zone ID string (truncated to 20)
    lcd.setCursor(0, 3);
    String zoneLine = String(ZONE_ID_STR) + " " + String(ZONE_NAME);
    if (zoneLine.length() > 20) zoneLine = zoneLine.substring(0, 20);
    lcd.print(zoneLine);

  } else {
    // ── Page 1: Zone score & advice ──
    // Row 0: Zone Score: 4/5
    lcd.setCursor(0, 0);
    lcd.print("Zone Score: ");
    lcd.print(score);
    lcd.print("/5");

    // Row 1: Status: OPTIMAL
    lcd.setCursor(0, 1);
    lcd.print("Status: ");
    lcd.print(getStatusLabel(score));

    // Row 2: Advice:
    lcd.setCursor(0, 2);
    lcd.print("Advice:");

    // Row 3: advice text
    lcd.setCursor(0, 3);
    String a = advice;
    if (a.length() > 20) a = a.substring(0, 20);
    lcd.print(a);
  }
}

// ================================================================
// SEND TO SERVER
// ================================================================
void sendToServer(float temp, float hum, int air, int sound,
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

  // ── Build JSON ──
  // zone_id MUST be the string "zone-a" (or whichever zone this
  // device belongs to), NOT an integer. The backend stores zone_id
  // as VARCHAR(50) and joins on it as a string.
  StaticJsonDocument<512> doc;
  doc["zone_id"]         = ZONE_ID_STR;          // ✅ string, e.g. "zone-a"
  doc["temperature"]     = round(temp * 100.0) / 100.0;
  doc["humidity"]        = round(hum  * 100.0) / 100.0;
  doc["air_quality"]     = air;
  doc["sound_level"]     = sound;
  doc["sound_condition"] = soundCond;
  doc["light_level"]     = light;
  doc["light_condition"] = lightCond;
  doc["fan_status"]      = fanOn ? 1 : 0;
  doc["study_advice"]    = advice;

  String payload;
  serializeJson(doc, payload);

  Serial.println("[HTTP] POST → " + String(SERVER_URL));
  Serial.println("[HTTP] Payload: " + payload);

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

  // Relay — fan starts OFF (active-LOW relay: HIGH = relay OFF)
  pinMode(RELAY_PIN, OUTPUT);
  digitalWrite(RELAY_PIN, HIGH);

  // DHT
  dht.begin();

  // LCD
  lcd.init();
  lcd.backlight();
  lcd.setCursor(0, 0);
  lcd.print("SMART LIBRARY SYS");
  lcd.setCursor(0, 1);
  lcd.print(String(ZONE_ID_STR) + ": " + String(ZONE_NAME).substring(0, 12));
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
    lcd.print(WiFi.localIP().toString());
    lcd.setCursor(0, 2);
    lcd.print("Zone: ");
    lcd.print(ZONE_ID_STR);
    lcd.setCursor(0, 3);
    lcd.print(String(ZONE_NAME).substring(0, 20));
  } else {
    Serial.println("\n[WiFi] FAILED — offline mode");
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

  // ── Read sensors ──
  float temperature = dht.readTemperature();
  float humidity    = dht.readHumidity();
  int   airQuality  = analogRead(MQ_PIN);
  int   soundLevel  = analogRead(SOUND_PIN);
  int   lightLevel  = analogRead(LIGHT_PIN);

  // Guard: bad DHT read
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

  // ── Derived conditions ──
  String lightCond = getLightCondition(lightLevel);
  String soundCond = getSoundCondition(soundLevel);
  String advice    = getStudyAdvice(lightLevel, soundLevel, temperature);

  // ── Fan auto-control ──
  bool fanOn = (temperature > TEMP_THRESHOLD || airQuality > MQ_THRESHOLD);
  digitalWrite(RELAY_PIN, fanOn ? LOW : HIGH);   // active-LOW relay

  // ── Zone score ──
  int    score       = scoreZone(temperature, humidity, airQuality, soundLevel, lightLevel);
  String statusLabel = getStatusLabel(score);

  // ── Serial output ──
  Serial.println("================================");
  Serial.printf("  ZONE: %s — %s\n", ZONE_ID_STR, ZONE_NAME);
  Serial.println("================================");
  Serial.printf("  Temperature:  %.2f °C\n",   temperature);
  Serial.printf("  Humidity:     %.2f %%\n",    humidity);
  Serial.printf("  Air Quality:  %d ppm\n",     airQuality);
  Serial.printf("  Sound Level:  %d  [%s]\n",   soundLevel, soundCond.c_str());
  Serial.printf("  Light Level:  %d  [%s]\n",   lightLevel, lightCond.c_str());
  Serial.printf("  Fan:          %s\n",          fanOn ? "ON" : "OFF");
  Serial.printf("  Zone Score:   %d/5  %s\n",   score, statusLabel.c_str());
  Serial.printf("  Advice:       %s\n",          advice.c_str());
  Serial.println("================================");

  // ── LCD cycling ──
  if (now - lastLCDCycle >= LCD_CYCLE_MS) {
    lcdPage      = (lcdPage + 1) % 2;
    lastLCDCycle = now;
  }
  updateLCD(temperature, humidity, airQuality, soundLevel, lightLevel,
            fanOn, score, advice);

  // ── Send to backend every SEND_INTERVAL_MS ──
  if (now - lastSendTime >= SEND_INTERVAL_MS) {
    lastSendTime = now;
    sendToServer(temperature, humidity, airQuality, soundLevel, lightLevel,
                 fanOn, soundCond, lightCond, advice);
  }

  delay(500);
}
