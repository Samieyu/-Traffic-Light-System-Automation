#pragma once

#include <WiFi.h>
#include <WebServer.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <freertos/queue.h>
#include <freertos/semphr.h>

// Trusted Root CA bundle for *.onrender.com:
// 1) GlobalSign Root CA (verified active chain for traffic-light-system-automation-1.onrender.com via Google Trust Services WE1)
// 2) ISRG Root X1 (Let's Encrypt official root CA fallback)
// Never use client.setInsecure().
static const char* RENDER_ROOT_CA = R"EOF(
-----BEGIN CERTIFICATE-----
MIIDdTCCAl2gAwIBAgILBAAAAAABFUtaw5QwDQYJKoZIhvcNAQEFBQAwVzELMAkG
A1UEBhMCQkUxGTAXBgNVBAoTEEdsb2JhbFNpZ24gbnYtc2ExEDAOBgNVBAsTB1Jv
b3QgQ0ExGzAZBgNVBAMTEkdsb2JhbFNpZ24gUm9vdCBDQTAeFw05ODA5MDExMjAw
MDBaFw0yODAxMjgxMjAwMDBaMFcxCzAJBgNVBAYTAkJFMRkwFwYDVQQKExBHbG9i
YWxTaWduIG52LXNhMRAwDgYDVQQLEwdSb290IENBMRswGQYDVQQDExJHbG9iYWxT
aWduIFJvb3QgQ0EwggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEKAoIBAQDaDuaZ
jc6j40+Kfvvxi4Mla+pIH/EqsLmVEQS98GPR4mdmzxzdzxtIK+6NiY6arymAZavp
xy0Sy6scTHAHoT0KMM0VjU/43dSMUBUc71DuxC73/OlS8pF94G3VNTCOXkNz8kHp
1Wrjsok6Vjk4bwY8iGlbKk3Fp1S4bInMm/k8yuX9ifUSPJJ4ltbcdG6TRGHRjcdG
snUOhugZitVtbNV4FpWi6cgKOOvyJBNPc1STE4U6G7weNLWLBYy5d4ux2x8gkasJ
U26Qzns3dLlwR5EiUWMWea6xrkEmCMgZK9FGqkjWZCrXgzT/LCrBbBlDSgeF59N8
9iFo7+ryUp9/k5DPAgMBAAGjQjBAMA4GA1UdDwEB/wQEAwIBBjAPBgNVHRMBAf8E
BTADAQH/MB0GA1UdDgQWBBRge2YaRQ2XyolQL30EzTSo//z9SzANBgkqhkiG9w0B
AQUFAAOCAQEA1nPnfE920I2/7LqivjTFKDK1fPxsnCwrvQmeU79rXqoRSLblCKOz
yj1hTdNGCbM+w6DjY1Ub8rrvrTnhQ7k4o+YviiY776BQVvnGCv04zcQLcFGUl5gE
38NflNUVyRRBnMRddWQVDf9VMOyGj/8N7yy5Y0b2qvzfvGn9LhJIZJrglfCm7ymP
AbEVtQwdpf5pLGkkeB6zpxxxYu7KyJesF12KwvhHhm4qxFYxldBniYUr+WymXUad
DKqC5JlR3XC321Y9YeRq4VzW9v493kHMB65jUr9TU/Qr6cf9tveCX4XSQRjbgbME
HMUfpIBvFSDJ3gyICh3WZlXi/EjJKSZp4A==
-----END CERTIFICATE-----
-----BEGIN CERTIFICATE-----
MIIFazCCA1OgAwIBAgIRAIIQz7DSQONZRGPgu2OCiwAwDQYJKoZIhvcNAQELBQAw
TzELMAkGA1UEBhMCVVMxKTAnBgNVBAoTIEludGVybmV0IFNlY3VyaXR5IFJlc2Vh
cmNoIEdyb3VwMRUwEwYDVQQDEwxJU1JHIFJvb3QgWDEwHhcNMTUwNjA0MTEwNDM4
WhcNMzUwNjA0MTEwNDM4WjBPMQswCQYDVQQGEwJVUzEpMCcGA1UEChMgSW50ZXJu
ZXQgU2VjdXJpdHkgUmVzZWFyY2ggR3JvdXAxFTATBgNVBAMTDElTUkcgUm9vdCBY
MTCCAiIwDQYJKoZIhvcNAQEBBQADggIPADCCAgoCggIBAK3oJHP0FDfzm54rVygc
h77ct984kIxuPOZXoHj3dcKi/vVqbvYATyjb3miGbESTtrFj/RQSa78f0uoxmyF+
0TM8ukj13Xnfs7j/EvEhmkvBioZxaUpmZmyPfjxwv60pIgbz5MDmgK7iS4+3mX6U
A5/TR5d8mUgjU+g4rk8Kb4Mu0UlXjIB0ttov0DiNewNwIRt18jA8+o+u3dpjq+sW
T8KOEUt+zwvo/7V3LvSye0rgTBIlDHCNAymg4VMk7BPZ7hm/ELNKjD+Jo2FR3qyH
B5T0Y3HsLuJvW5iB4YlcNHlsdu87kGJ55tukmi8mxdAQ4Q7e2RCOFvu396j3x+UC
B5iPNgiV5+I3lg02dZ77DnKxHZu8A/lJBdiB3QW0KtZB6awBdpUKD9jf1b0SHzUv
KBds0pjBqAlkd25HN7rOrFleaJ1/ctaJxQZBKT5ZPt0m9STJEadao0xAH0ahmbWn
OlFuhjuefXKnEgV4We0+UXgVCwOPjdAvBbI+e0ocS3MFEvzG6uBQE3xDk3SzynTn
jh8BCNAw1FtxNrQHusEwMFxIt4I7mKZ9YIqioymCzLq9gwQbooMDQaHWBfEbwrbw
qHyGO0aoSCqI3Haadr8faqU9GY/rOPNk3sgrDQoo//fb4hVC1CLQJ13hef4Y53CI
rU7m2Ys6xt0nUW7/vGT1M0NPAgMBAAGjQjBAMA4GA1UdDwEB/wQEAwIBBjAPBgNV
HRMBAf8EBTADAQH/MB0GA1UdDgQWBBR5tFnme7bl5AFzgAiIyBpY9umbbjANBgkq
hkiG9w0BAQsFAAOCAgEAVR9YqbyyqFDQDLHYGmkgJykIrGF1XIpu+ILlaS/V9lZL
ubhzEFnTIZd+50xx+7LSYK05qAvqFyFWhfFQDlnrzuBZ6brJFe+GnY+EgPbk6ZGQ
3BebYhtF8GaV0nxvwuo77x/Py9auJ/GpsMiu/X1+mvoiBOv/2X/qkSsisRcOj/KK
NFtY2PwByVS5uCbMiogziUwthDyC3+6WVwW6LLv3xLfHTjuCvjHIInNzktHCgKQ5
ORAzI4JMPJ+GslWYHb4phowim57iaztXOoJwTdwJx4nLCgdNbOhdjsnvzqvHu7Ur
TkXWStAmzOVyyghqpZXjFaH3pO3JLF+l+/+sKAIuvtd7u+Nxe5AW0wdeRlN8NwdC
jNPElpzVmbUq4JUagEiuTDkHzsxHpFKVK7q4+63SM1N95R1NbdWhscdCb+ZAJzVc
oyi3B43njTOQ5yOf+1CceWxG1bQVs5ZufpsMljq4Ui0/1lvh+wjChP4kqKOJ2qxq
4RgqsahDYVvTH9w7jXbyLeiNdd8XM2w9U/t7y0Ff/9yi0GE44Za4rF2LN9d11TPA
mRGunUHBcnWEvgJBQl9nJEiU0Zsnvgc/ubhPgXRR4Xq37Z0j4r7g1SgEEzwxA57d
emyPxgcYxn/eR44/KJ4EBs+lVDR3veyJm+kXQ99b21/+jh5Xos1AnX5iItreGCc=
-----END CERTIFICATE-----
)EOF";

inline void esp32EnableCors(WebServer& server) {
  server.enableCORS(true);
}

enum CloudCommandType : uint8_t {
  CMD_CONTROL = 1,
  CMD_MODE    = 2,
  CMD_CONFIG  = 3
};

struct CloudCommand {
  long id;
  CloudCommandType type;
  char dir[4];
  char color[12];
  char mode[16];
  int red;
  int yellow;
  int green;
  int maxEmergency;
};

struct CloudAck {
  long id;
  bool ok;
  char error[128];
};

struct CloudStateSnapshot {
  char mode[16];
  int phase;
  int countdown;
  char localIp[20];
  bool wifiConnected;
};

struct TrafficCloudHandlers {
  bool (*onControl)(const char* dir, const char* color, String& errOut);
  bool (*onMode)(const char* mode, const char* dir, String& errOut);
  bool (*onConfig)(int red, int yellow, int green, int maxEmergency, String& errOut);
};

class Esp32CloudClient {
public:
  Esp32CloudClient(
    const char* baseUrl,
    const char* deviceId,
    const char* deviceKey,
    const char* wifiSsid,
    const char* wifiPass
  )
    : _baseUrl(baseUrl),
      _deviceId(deviceId),
      _deviceKey(deviceKey),
      _wifiSsid(wifiSsid),
      _wifiPass(wifiPass) {}

  void begin() {
    _stateMutex = xSemaphoreCreateMutex();
    _cmdQueue   = xQueueCreate(16, sizeof(CloudCommand));
    _ackQueue   = xQueueCreate(16, sizeof(CloudAck));
    memset(&_snapshot, 0, sizeof(_snapshot));
    strlcpy(_snapshot.mode, "fixed", sizeof(_snapshot.mode));

    // Pin cloud HTTPS networking to Core 0 so loop() on Core 1 never blocks
    xTaskCreatePinnedToCore(
      cloudTaskEntry,
      "Esp32CloudTask",
      10240,
      this,
      1,
      &_taskHandle,
      0
    );
  }

  // Called from main loop() to share current traffic-light state safely
  void updateState(const char* mode, int phase, int countdown) {
    if (!_stateMutex) return;
    if (xSemaphoreTake(_stateMutex, pdMS_TO_TICKS(5)) == pdTRUE) {
      strlcpy(_snapshot.mode, mode ? mode : "fixed", sizeof(_snapshot.mode));
      _snapshot.phase = phase;
      _snapshot.countdown = countdown;
      _snapshot.wifiConnected = (WiFi.status() == WL_CONNECTED);
      String ip = _snapshot.wifiConnected ? WiFi.localIP().toString() : String("0.0.0.0");
      strlcpy(_snapshot.localIp, ip.c_str(), sizeof(_snapshot.localIp));
      xSemaphoreGive(_stateMutex);
    }
  }

  // Called from main loop() to apply queued commands safely and send acks back
  void processPendingCommands(const TrafficCloudHandlers& handlers) {
    if (!_cmdQueue || !_ackQueue) return;
    CloudCommand cmd;
    while (xQueueReceive(_cmdQueue, &cmd, 0) == pdTRUE) {
      String err;
      bool ok = false;
      if (cmd.type == CMD_CONTROL) {
        ok = handlers.onControl && handlers.onControl(cmd.dir, cmd.color, err);
      } else if (cmd.type == CMD_MODE) {
        ok = handlers.onMode && handlers.onMode(cmd.mode, cmd.dir, err);
      } else if (cmd.type == CMD_CONFIG) {
        ok = handlers.onConfig && handlers.onConfig(cmd.red, cmd.yellow, cmd.green, cmd.maxEmergency, err);
      } else {
        err = "Unsupported command type";
      }

      CloudAck ack;
      ack.id = cmd.id;
      ack.ok = ok;
      strlcpy(ack.error, err.c_str(), sizeof(ack.error));
      xQueueSend(_ackQueue, &ack, 0);
    }
  }

private:
  static constexpr size_t HANDLED_RING_SIZE = 32;
  static constexpr size_t MAX_ACK_RETRIES = 16;

  const char* _baseUrl;
  const char* _deviceId;
  const char* _deviceKey;
  const char* _wifiSsid;
  const char* _wifiPass;

  SemaphoreHandle_t _stateMutex = nullptr;
  QueueHandle_t _cmdQueue = nullptr;
  QueueHandle_t _ackQueue = nullptr;
  TaskHandle_t _taskHandle = nullptr;
  CloudStateSnapshot _snapshot;

  long _handledIds[HANDLED_RING_SIZE] = {0};
  size_t _handledHead = 0;

  struct PendingAckEntry {
    bool active;
    CloudAck ack;
  };
  PendingAckEntry _pendingAcks[MAX_ACK_RETRIES] = {};

  unsigned long _lastWifiAttemptMs = 0;
  unsigned long _lastHeartbeatMs = 0;
  unsigned long _backoffMs = 0;

  static void cloudTaskEntry(void* param) {
    static_cast<Esp32CloudClient*>(param)->runTask();
  }

  bool isHandled(long id) const {
    for (size_t i = 0; i < HANDLED_RING_SIZE; i++) {
      if (_handledIds[i] == id) return true;
    }
    return false;
  }

  void markHandled(long id) {
    _handledIds[_handledHead] = id;
    _handledHead = (_handledHead + 1) % HANDLED_RING_SIZE;
  }

  void queueAckForRetry(const CloudAck& ack) {
    for (size_t i = 0; i < MAX_ACK_RETRIES; i++) {
      if (_pendingAcks[i].active && _pendingAcks[i].ack.id == ack.id) {
        _pendingAcks[i].ack = ack;
        return;
      }
    }
    for (size_t i = 0; i < MAX_ACK_RETRIES; i++) {
      if (!_pendingAcks[i].active) {
        _pendingAcks[i].active = true;
        _pendingAcks[i].ack = ack;
        return;
      }
    }
  }

  void flushAcks() {
    CloudAck ack;
    while (xQueueReceive(_ackQueue, &ack, 0) == pdTRUE) {
      queueAckForRetry(ack);
    }
    for (size_t i = 0; i < MAX_ACK_RETRIES; i++) {
      if (_pendingAcks[i].active) {
        if (sendAck(_pendingAcks[i].ack)) {
          _pendingAcks[i].active = false;
        }
      }
    }
  }

  void ensureWifiConnected() {
    if (WiFi.status() == WL_CONNECTED) return;
    unsigned long now = millis();
    if (_lastWifiAttemptMs != 0 && (now - _lastWifiAttemptMs) < 10000) return;
    _lastWifiAttemptMs = now;
    WiFi.disconnect(false);
    WiFi.begin(_wifiSsid, _wifiPass);
  }

  void applyBackoff() {
    _backoffMs = _backoffMs == 0 ? 5000 : (_backoffMs < 30000 ? _backoffMs * 2 : 30000);
  }

  void runTask() {
    for (;;) {
      ensureWifiConnected();

      if (WiFi.status() == WL_CONNECTED) {
        flushAcks();

        unsigned long now = millis();
        unsigned long waitMs = _backoffMs > 4000 ? _backoffMs : 4000;
        if (_lastHeartbeatMs == 0 || (now - _lastHeartbeatMs) >= waitMs) {
          _lastHeartbeatMs = now;
          sendHeartbeat();
          flushAcks();
        }
      }
      vTaskDelay(pdMS_TO_TICKS(250));
    }
  }

  void sendHeartbeat() {
    CloudStateSnapshot snap;
    if (xSemaphoreTake(_stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
      snap = _snapshot;
      xSemaphoreGive(_stateMutex);
    } else {
      return;
    }

    WiFiClientSecure client;
    client.setCACert(RENDER_ROOT_CA);

    HTTPClient http;
    http.setTimeout(5000);
    String url = String(_baseUrl) + "/api/device/heartbeat";
    if (!http.begin(client, url)) {
      applyBackoff();
      return;
    }

    http.addHeader("Content-Type", "application/json");
    http.addHeader("X-Device-Key", _deviceKey);

    JsonDocument reqDoc;
    reqDoc["device_id"] = _deviceId;
    reqDoc["local_ip"] = snap.localIp;
    reqDoc["wifi_connected"] = snap.wifiConnected;
    reqDoc["mode"] = snap.mode;
    reqDoc["phase"] = snap.phase;
    reqDoc["countdown"] = snap.countdown;

    String body;
    serializeJson(reqDoc, body);

    int code = http.POST(body);
    if (code != 200) {
      http.end();
      applyBackoff();
      return;
    }

    _backoffMs = 0;
    String resp = http.getString();
    http.end();

    JsonDocument respDoc;
    if (deserializeJson(respDoc, resp) != DeserializationError::Ok) return;
    JsonArray commands = respDoc["commands"].as<JsonArray>();
    if (commands.isNull()) return;

    for (JsonObject cmdObj : commands) {
      long cmdId = cmdObj["id"] | 0L;
      if (cmdId <= 0 || isHandled(cmdId)) {
        continue; // Already queued/handled; avoid duplicate execution
      }

      const char* cmdType = cmdObj["command_type"] | "";
      JsonObject payload = cmdObj["payload"].as<JsonObject>();

      CloudCommand cmd;
      memset(&cmd, 0, sizeof(cmd));
      cmd.id = cmdId;

      if (strcmp(cmdType, "control") == 0) {
        cmd.type = CMD_CONTROL;
        strlcpy(cmd.dir, payload["dir"] | "", sizeof(cmd.dir));
        strlcpy(cmd.color, payload["color"] | "", sizeof(cmd.color));
      } else if (strcmp(cmdType, "mode") == 0) {
        cmd.type = CMD_MODE;
        strlcpy(cmd.mode, payload["mode"] | "", sizeof(cmd.mode));
        strlcpy(cmd.dir, payload["dir"] | "", sizeof(cmd.dir));
      } else if (strcmp(cmdType, "config") == 0) {
        cmd.type = CMD_CONFIG;
        cmd.red = payload["red"] | 0;
        cmd.yellow = payload["yellow"] | 0;
        cmd.green = payload["green"] | 0;
        cmd.maxEmergency = payload["maxEmergency"] | 0;
      } else {
        markHandled(cmdId);
        CloudAck badAck;
        badAck.id = cmdId;
        badAck.ok = false;
        strlcpy(badAck.error, "Unknown command_type", sizeof(badAck.error));
        queueAckForRetry(badAck);
        continue;
      }

      if (xQueueSend(_cmdQueue, &cmd, 0) == pdTRUE) {
        markHandled(cmdId);
      }
    }
  }

  bool sendAck(const CloudAck& ack) {
    WiFiClientSecure client;
    client.setCACert(RENDER_ROOT_CA);

    HTTPClient http;
    http.setTimeout(5000);
    String url = String(_baseUrl) + "/api/device/commands/" + String(ack.id) + "/ack";
    if (!http.begin(client, url)) return false;

    http.addHeader("Content-Type", "application/json");
    http.addHeader("X-Device-Key", _deviceKey);

    JsonDocument doc;
    doc["device_id"] = _deviceId;
    doc["status"] = ack.ok ? "acked" : "failed";
    if (!ack.ok && strlen(ack.error) > 0) {
      doc["error"] = ack.error;
    }

    String body;
    serializeJson(doc, body);
    int code = http.POST(body);
    http.end();
    return (code >= 200 && code < 300) || code == 409;
  }
};
