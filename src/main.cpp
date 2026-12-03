// Fraunhofer, milestone 1 (bring-up): PSRAM, camera init, OV3660 PID, one frame, all reported on serial.
#include <Arduino.h>
#include "camera.h"

static esp_err_t camErr = ESP_FAIL;

static void report() {
  Serial.println();
  Serial.println("Fraunhofer bring-up");
  Serial.printf("PSRAM: %s, %u bytes, %u free\n", psramFound() ? "found" : "NOT FOUND",
                ESP.getPsramSize(), ESP.getFreePsram());
  Serial.printf("Flash: %u bytes\n", ESP.getFlashChipSize());
  if (camErr != ESP_OK) {
    Serial.printf("CAMERA INIT FAILED: 0x%x (%s)\n", camErr, cameraErrorName(camErr));
    return;
  }
  sensor_t *s = esp_camera_sensor_get();
  Serial.printf("Sensor PID: 0x%04x (%s)\n", s->id.PID,
                s->id.PID == OV3660_PID ? "OV3660, as expected" : "NOT an OV3660");

  uint32_t t0 = millis();
  camera_fb_t *fb = esp_camera_fb_get();
  if (!fb) {
    Serial.println("FRAME CAPTURE FAILED");
    return;
  }
  Serial.printf("Frame: %ux%u, %u bytes, format %d, %lu ms\n", fb->width, fb->height, fb->len,
                fb->format, (unsigned long)(millis() - t0));
  esp_camera_fb_return(fb);
  Serial.println("Bring-up done");
}

void setup() {
  Serial.begin(115200);
  delay(2000);  // give the USB serial port time to appear on the PC
  camErr = cameraBegin(FRAMESIZE_VGA, PIXFORMAT_RGB565);
  report();
}

void loop() {
  // Repeat the report every 10 s, so it is not missed when the monitor opens late.
  static uint32_t last = millis();
  if (millis() - last > 10000) {
    last = millis();
    report();
  }
}
