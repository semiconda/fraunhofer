#pragma once
#include <esp_camera.h>

// Camera pins of the Freenove ESP32-S3-WROOM CAM layout (same as CAMERA_MODEL_ESP32S3_EYE).
// Assumed from the board's documentation; confirmed when the OV3660 PID reads back at bring-up.
namespace campins {
constexpr int PWDN = -1, RESET = -1, XCLK = 15, SIOD = 4, SIOC = 5;
constexpr int Y9 = 16, Y8 = 17, Y7 = 18, Y6 = 12, Y5 = 10, Y4 = 8, Y3 = 9, Y2 = 11;
constexpr int VSYNC = 6, HREF = 7, PCLK = 13;
}

// Starts the camera with frame buffers in PSRAM. Returns ESP_OK or the esp_camera error code.
esp_err_t cameraBegin(framesize_t size, pixformat_t format);

// Human-readable name of an esp_camera error, for the serial log and the status bar.
const char *cameraErrorName(esp_err_t err);
