# ESP32 Cloud Communication Integration

## Important Firmware Note
`frontend/arduino/traffic_light.ino` is preserved untouched.
The integrated 3-relay (`GPIO 25 = RED`, `GPIO 26 = YELLOW`, `GPIO 27 = GREEN`, active-low) cloud-enabled sketch is in:
- `firmware/traffic_light_cloud/traffic_light_cloud.ino`
- `firmware/esp32_cloud_client.h`

## Render Environment Variables
Add these in your Render Web Service -> Environment:
- `ESP32_DEVICE_KEY` = strong random 32+ byte secret (keep private, never commit)
- `ESP32_DEVICE_ID` = `traffic-esp32-001`
- `ESP32_HEARTBEAT_TIMEOUT_MS` = `30000`

## Firmware Setup (`firmware/traffic_light_cloud/secrets.h`, gitignored)
Create `firmware/traffic_light_cloud/secrets.h` locally (never commit it):
```cpp
#pragma once
#define WIFI_SSID  "YOUR_WIFI"
#define WIFI_PASS  "YOUR_WIFI_PASSWORD"
#define DEVICE_KEY "SAME_SECRET_AS_RENDER_ESP32_DEVICE_KEY"
```

## Architecture Highlights
- **Non-blocking FreeRTOS Cloud Task (Core 0):** TLS + HTTPS heartbeats and ack retries run on Core 0 so Core 1 traffic-light timing and local `WebServer` never block.
- **Reliable Command Queue & Ack:** Commands pass from Core 0 -> Core 1 via FreeRTOS queue, execute on Core 1, and only then enqueue `acked`/`failed` back to Core 0 with duplicate-ID protection (`_handledIds` ring buffer) and retryable acks.
- **Verified TLS:** `RENDER_ROOT_CA` bundles the verified **GlobalSign Root CA** (active for `*.onrender.com`) and **ISRG Root X1** — `client.setInsecure()` is never used.
- **3-Relay Safety:** `allRelaysOff()` always runs before energizing any relay; unsupported multi-direction (`S`/`E`/`W`) `/control` requests are safely rejected with a descriptive failure.
