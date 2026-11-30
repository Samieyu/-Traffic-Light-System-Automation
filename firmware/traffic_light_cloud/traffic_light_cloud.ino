#include <WiFi.h>
#include <WebServer.h>
#include <ArduinoJson.h>
#include "../esp32_cloud_client.h"
#include "secrets.h" // Local gitignored file: WIFI_SSID, WIFI_PASS, DEVICE_KEY

// ============ HARDWARE CONFIG (3-Relay Active-Low) ============
const int RED_RELAY    = 25;
const int YELLOW_RELAY = 26;
const int GREEN_RELAY  = 27;

const int RELAY_ON  = LOW;
const int RELAY_OFF = HIGH;

// ============ CLOUD CONFIG ============
const char* CLOUD_BASE_URL = "https://traffic-light-system-automation-1.onrender.com";
const char* DEVICE_ID      = "traffic-esp32-001";

// ============ STATE ============
String mode = "fixed";
int phase = 0; // 0 = Green, 1 = Yellow, 2 = Red
int countdown = 30;
int fixedRed = 30;
int fixedYellow = 5;
int fixedGreen = 30;
int maxEmergencySec = 60;
unsigned long phaseStart = 0;
unsigned long emergencyStart = 0;

WebServer server(80);
Esp32CloudClient cloud(CLOUD_BASE_URL, DEVICE_ID, DEVICE_KEY, WIFI_SSID, WIFI_PASS);

// ============ RELAY SAFETY HELPERS ============
void allRelaysOff() {
  digitalWrite(RED_RELAY, RELAY_OFF);
  digitalWrite(YELLOW_RELAY, RELAY_OFF);
  digitalWrite(GREEN_RELAY, RELAY_OFF);
}

bool setSignalColor(const String& color) {
  String c = color;
  c.toLowerCase();
  if (c != "red" && c != "yellow" && c != "green") {
    return false;
  }
  // Always turn all relays off before energizing the target relay
  allRelaysOff();
  if (c == "red")    digitalWrite(RED_RELAY, RELAY_ON);
  if (c == "yellow") digitalWrite(YELLOW_RELAY, RELAY_ON);
  if (c == "green")  digitalWrite(GREEN_RELAY, RELAY_ON);
  return true;
}

void startPhase(int newPhase) {
  phase = newPhase;
  phaseStart = millis();
  if (phase == 0) {
    setSignalColor("green");
    countdown = fixedGreen;
  } else if (phase == 1) {
    setSignalColor("yellow");
    countdown = fixedYellow;
  } else {
    phase = 2;
    setSignalColor("red");
    countdown = fixedRed;
  }
}

bool applyModeChange(const String& nextMode, const String& dir, String& errOut) {
  String m = nextMode;
  m.toLowerCase();
  if (m == "fixed") {
    mode = "fixed";
    startPhase(0);
    return true;
  }
  if (m == "emergency") {
    if (dir.length() > 0 && dir != "N" && dir != "S" && dir != "E" && dir != "W") {
      errOut = "Invalid emergency direction";
      return false;
    }
    mode = "emergency";
    emergencyStart = millis();
    countdown = maxEmergencySec;
    setSignalColor("green");
    return true;
  }
  if (m == "manual") {
    mode = "manual";
    return true;
  }
  errOut = "Invalid mode (expected fixed, emergency, or manual)";
  return false;
}

bool applyConfigChange(int r, int y, int g, int mx, String& errOut) {
  if (r < 5 || r > 300 || y < 2 || y > 60 || g < 5 || g > 300 || mx < 5 || mx > 600) {
    errOut = "Timing values out of safe range";
    return false;
  }
  fixedRed = r;
  fixedYellow = y;
  fixedGreen = g;
  maxEmergencySec = mx;
  return true;
}

// ============ CLOUD CALLBACKS (RUN ON MAIN LOOP) ============
bool handleCloudControl(const char* dir, const char* color, String& errOut) {
  if (dir && strlen(dir) > 0 && strcmp(dir, "N") != 0) {
    errOut = "Unsupported directional control: hardware has 1 signal head (3 relays on GPIO 25/26/27)";
    return false;
  }
  mode = "manual";
  if (!setSignalColor(color ? String(color) : String(""))) {
    errOut = "Invalid color (expected red, yellow, or green)";
    return false;
  }
  return true;
}

bool handleCloudMode(const char* nextMode, const char* dir, String& errOut) {
  return applyModeChange(nextMode ? String(nextMode) : String(""), dir ? String(dir) : String(""), errOut);
}

bool handleCloudConfig(int r, int y, int g, int mx, String& errOut) {
  return applyConfigChange(r, y, g, mx, errOut);
}

// ============ LOCAL HTTP HANDLERS ============
void handleStatus() {
  JsonDocument doc;
  doc["mode"] = mode;
  doc["countdown"] = countdown;
  doc["phase"] = phase;
  doc["wifiConnected"] = (WiFi.status() == WL_CONNECTED);
  doc["ip"] = (WiFi.status() == WL_CONNECTED) ? WiFi.localIP().toString() : "0.0.0.0";
  String out;
  serializeJson(doc, out);
  server.send(200, "application/json", out);
}

void handleControl() {
  if (!server.hasArg("color")) {
    server.send(400, "text/plain", "missing color");
    return;
  }
  String dir = server.hasArg("dir") ? server.arg("dir") : "";
  if (dir.length() > 0 && dir != "N") {
    server.send(400, "text/plain", "unsupported direction for 3-relay hardware");
    return;
  }
  mode = "manual";
  if (!setSignalColor(server.arg("color"))) {
    server.send(400, "text/plain", "invalid color");
    return;
  }
  server.send(200, "text/plain", "OK");
}

void handleMode() {
  if (!server.hasArg("mode")) {
    server.send(400, "text/plain", "missing mode");
    return;
  }
  String err;
  String dir = server.hasArg("dir") ? server.arg("dir") : "";
  if (!applyModeChange(server.arg("mode"), dir, err)) {
    server.send(400, "text/plain", err);
    return;
  }
  server.send(200, "text/plain", "OK " + mode);
}

void handleConfig() {
  int r = server.hasArg("red") ? server.arg("red").toInt() : fixedRed;
  int y = server.hasArg("yellow") ? server.arg("yellow").toInt() : fixedYellow;
  int g = server.hasArg("green") ? server.arg("green").toInt() : fixedGreen;
  int mx = server.hasArg("maxEmergency") ? server.arg("maxEmergency").toInt() : maxEmergencySec;
  String err;
  if (!applyConfigChange(r, y, g, mx, err)) {
    server.send(400, "text/plain", err);
    return;
  }
  server.send(200, "text/plain", "OK config");
}

// ============ SETUP & LOOP ============
void setup() {
  Serial.begin(115200);
  pinMode(RED_RELAY, OUTPUT);
  pinMode(YELLOW_RELAY, OUTPUT);
  pinMode(GREEN_RELAY, OUTPUT);
  allRelaysOff();

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  unsigned long wifiWaitStart = millis();
  while (WiFi.status() != WL_CONNECTED && (millis() - wifiWaitStart) < 10000) {
    delay(250);
  }
  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("ESP32 IP: " + WiFi.localIP().toString());
  } else {
    Serial.println("WiFi connecting in background; local traffic light active.");
  }

  esp32EnableCors(server);
  server.on("/status",  handleStatus);
  server.on("/control", handleControl);
  server.on("/mode",    handleMode);
  server.on("/config",  handleConfig);
  server.begin();

  startPhase(0);
  cloud.begin();
}

void loop() {
  server.handleClient();

  TrafficCloudHandlers handlers = {
    handleCloudControl,
    handleCloudMode,
    handleCloudConfig
  };
  cloud.processPendingCommands(handlers);

  unsigned long now = millis();
  if (mode == "fixed") {
    if (now - phaseStart >= 1000) {
      phaseStart = now;
      if (countdown > 0) countdown--;
      if (countdown == 0) startPhase((phase + 1) % 3);
    }
  } else if (mode == "emergency") {
    unsigned long elapsed = (now - emergencyStart) / 1000UL;
    countdown = (elapsed < (unsigned long)maxEmergencySec) ? (maxEmergencySec - (int)elapsed) : 0;
    if (now - emergencyStart >= (unsigned long)maxEmergencySec * 1000UL) {
      mode = "fixed";
      startPhase(0);
    }
  }

  cloud.updateState(mode.c_str(), phase, countdown);
}
