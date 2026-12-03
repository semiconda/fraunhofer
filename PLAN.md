# Fraunhofer: plan (draft)

Local working document (gitignored). Scope decided 2026-12-03: **everything in the brief, today**, including the
box model (designed and exported, printed later). Order chosen so that work without the board runs while the
board is being checked. Each step says what the user sees when it is done.

## Status (2026-12-03, end of first session)

- Done: A3, A4, A5, A6 (phone app, demo mode, analysis, data; browser tests pass); A1 partly (firmware
  project builds; native env waits for the compiler); B1 code written (bring-up firmware), not run.
- Not started: A2 in C++ (`lib/dsp` + native tests), B2–B6 firmware, C1–C5.
- Details and the next steps: `handover.md`.

## Track A: no board needed (Claude)

| # | Step | Done when the user sees |
|---|---|---|
| A1 | Project skeleton: `platformio.ini` (S3, 16 MB, OPI PSRAM, LittleFS), `native` test env, folders | `pio run` builds; `pio test -e native` runs |
| A2 | `lib/dsp`: ROI band, profile, averaging, dark subtraction, peaks, FWHM, smoothing, calibration fit, line matching; native tests | all native tests pass |
| A3 | Web app in `data/`: Live, Raw/ROI, Calibration, Analysis, Saved, Settings; dark/light; status bar; plain `<canvas>` chart; no external library | `data/index.html` opened on the laptop shows the app |
| A4 | Demo mode (brief §4.5): synthetic lamp, laser, LED, blackbody, noise, saturation; mock data source in the browser | every view works in a desktop browser, no board |
| A5 | Analysis in the browser: absorbance/transmission, comparison, colour fill, line library (`lines.json`), blackbody fit, kinetics, log scale, smoothing, response correction (`response.json`) | each one works on demo spectra |
| A6 | Data: save with name, time, notes, settings; list/rename/delete; CSV, PNG, settings JSON export/import | a demo spectrum saved, exported as CSV and PNG, reloaded |

## Track B: on the board (user runs, Claude writes)

| # | Step | Done when the user sees / reports |
|---|---|---|
| B1 | Bring-up (brief M1): serial log, PSRAM size, camera init with the Freenove pinout, OV3660 PID, one frame | serial log lines, copied back to Claude |
| B2 | Measure: frame rate per resolution, whether a band can be read at full resolution, the field of view | numbers in `SPEC.md` §4 |
| B3 | Network + preview (M2): AP `Fraunhofer`, page from LittleFS, JPEG snapshot | the phone shows the camera image |
| B4 | Pipeline (M3, M5): manual then auto ROI and exposure, RGB565 capture, profile over WebSocket at a few Hz, saturation, averaging, dark | the phone shows a live spectrum of a lamp |
| B5 | Calibration (M6): manual, then automatic from a fluorescent lamp; kept across reboots | the axis in nm; residuals shown |
| B6 | Storage (M7, M9): LittleFS, SD card if present, optional station mode | a spectrum saved on the board, still there after a reboot |

## Track C: end of the day

| # | Step | Done when |
|---|---|---|
| C1 | Measured numbers with their method (see below) | values and method in the README and the website |
| C2 | Box (M10, brief §9): install OpenSCAD then; parametric `enclosure/spectrometer.scad` from the user's measurements; STL per part, PNG renders | renders look right to the user; STLs exported |
| C3 | README (M11): flashing, assembly, printing, first use, troubleshooting | |
| C4 | Website `index.html`, in the user's words; GitHub Pages; wall card `project` `"3"`, student `semiconda` | the page is live, the card on the wall |
| C5 | PROGRESS.md entry in `class-board-2026` | pushed on the user's word |

## Measured numbers (decided 2026-12-03: everything interesting and easy)

Wavelength error of known lines after calibration (nm, mean and max) · spectral resolution (FWHM of the
narrowest line, nm) · live update rate (Hz) · usable wavelength range of the build. The app computes and shows
each one. Blackbody temperature left out: no incandescent bulb on hand.

## Needed from the user

- The board for B1: **not now** (user, 2026-12-03); track A goes first.
- Light sources: none on hand; demo mode first, the real source is open (`SPEC.md` §2).
- Box dimensions: from online sources (search running 2026-12-03); DVD piece not available yet, so the
  grating slot is sized for a standard DVD half (0.6 mm thick).
