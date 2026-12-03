#include "camera.h"

esp_err_t cameraBegin(framesize_t size, pixformat_t format) {
  camera_config_t c = {};
  c.pin_pwdn = campins::PWDN;
  c.pin_reset = campins::RESET;
  c.pin_xclk = campins::XCLK;
  c.pin_sccb_sda = campins::SIOD;
  c.pin_sccb_scl = campins::SIOC;
  c.pin_d7 = campins::Y9;
  c.pin_d6 = campins::Y8;
  c.pin_d5 = campins::Y7;
  c.pin_d4 = campins::Y6;
  c.pin_d3 = campins::Y5;
  c.pin_d2 = campins::Y4;
  c.pin_d1 = campins::Y3;
  c.pin_d0 = campins::Y2;
  c.pin_vsync = campins::VSYNC;
  c.pin_href = campins::HREF;
  c.pin_pclk = campins::PCLK;
  c.xclk_freq_hz = 20000000;
  c.ledc_timer = LEDC_TIMER_0;
  c.ledc_channel = LEDC_CHANNEL_0;
  c.pixel_format = format;
  c.frame_size = size;
  c.jpeg_quality = 12;
  c.fb_count = 1;
  c.fb_location = CAMERA_FB_IN_PSRAM;
  // Always hand out the newest frame: a measurement must not see a stale one.
  c.grab_mode = CAMERA_GRAB_LATEST;
  return esp_camera_init(&c);
}

const char *cameraErrorName(esp_err_t err) {
  switch (err) {
    case ESP_OK: return "ok";
    case ESP_ERR_NOT_FOUND: return "camera not found on the SCCB bus (pins, ribbon cable)";
    case ESP_ERR_NOT_SUPPORTED: return "sensor not supported";
    case ESP_ERR_NO_MEM: return "out of memory (is PSRAM enabled?)";
    case ESP_ERR_TIMEOUT: return "timeout";
    default: return esp_err_to_name(err);
  }
}
