# Fraunhofer: specification (draft, to review)

Local working document (gitignored). Source: the brief `fraunhofer.md`, which stays the full feature list;
this file records what is decided, what is proposed and what is still open. Items marked **Open** wait for the
user; items marked **Proposed** are Claude's suggestion, not decided.

## 1. What it is

A standalone visible-light spectrometer: an ESP32-S3 camera board looks at a slit through a diffraction grating,
turns the image into a spectrum and serves a web app over its own Wi-Fi; a phone is the display and control
panel. Fully offline: no internet, no cloud, no CDN, no AI at runtime.

Course frame: Project 3 of the course, one public repository (`semiconda/fraunhofer`), one project website
(`index.html` at the root, GitHub Pages), one wall card (`project` `"3"`). The class board is **not** used.

## 2. Decided (user, 2026-12-03)

- Hardware: the ESP32-S3-N16R8-CAM board with the OV3660 camera (brief §1), no class board.
- Grating: a **DVD piece** first.
- **Adapts without Claude:** every setting that depends on the build (grating, slit, ROI, exposure, calibration)
  is chosen in the phone app, automatically or by hand, and kept across reboots. Changing the grating or the
  slit must never need a code change or a reflash.
- Slit: material not chosen yet (two close edges: blades, tape or aluminium foil). The software must work with
  any of them.
- Box: a 3D-printed box is needed, **done at the end**; tools (OpenSCAD, slicer) installed only then.
- Claude's working documents (this file, `PLAN.md`, `handover.md`, `fraunhofer.md`, `CLAUDE.md`) are never
  pushed.
- **Deadline: 2026-12-03 (today), for everything in the brief, the box model included (printed later).**
- Measured numbers: everything interesting and easy to implement (user, 2026-12-03): wavelength error of known
  lines after calibration, spectral resolution (FWHM of the narrowest line), live update rate, usable
  wavelength range. Each one is computed and shown by the app itself, so it can be measured again without Claude.
- **No light source on hand** and **no DVD piece yet** (2026-12-03). Everything is built and tested in demo mode
  first. **Open:** the reference source for the real calibration. Sunlight needs nothing bought: its dark
  absorption lines (the Fraunhofer lines: Hα 656.3, Na D 589.0/589.6, Mg b 517.3, Hβ 486.1 nm) are known
  wavelengths. A fluorescent lamp has brighter, sharper lines and is what the brief's auto calibration assumes.
- Board and camera dimensions for the box come from online sources, not from measurements by the user.
- Author name wherever one is needed (README, website, wall card, box): **semiconda**.

## 3. Optics: what the software has to cope with

Grating equation, first order: d·sin θ = λ, θ measured from the straight-through direction.

| Grating | d | 400 nm | 550 nm | 700 nm | Visible span |
|---|---|---|---|---|---|
| DVD | 0.74 µm (≈1351 lines/mm) | 32.7° | 48.0° | 71.1° | 38.4° |
| Film 1000 lines/mm | 1.00 µm | 23.6° | 33.4° | 44.4° | 20.8° |
| CD | 1.6 µm | 14.5° | 20.1° | 25.9° | 11.5° |

Consequences:
- **The grating does not need to move in distance.** With the grating against the camera lens, the angles
  above do not depend on where it sits; what changes between gratings is the **viewing angle** (the camera's
  tilt relative to the slit direction: about 48–52° for a DVD, about 34° for the film). The slit-to-grating
  distance matters instead: a farther slit looks narrower (sharper lines, less light). So the box later needs a
  selectable angle per grating, and a slit distance that is fixed or adjustable (**Open**, decided with the box).
- **The DVD spectrum is wide (38°).** It must fit in the camera's horizontal field of view. Freenove's drawing
  of its OV3660 module gives 68° (probably diagonal, so about 57° horizontal, 44° vertical at 4:3), which
  leaves about 19° of margin. Other lenses exist (66°, 120°, 160°), so **confirm at bring-up**. If it does not
  fit, the app shows the part that does, and the user turns the camera.
- **The pixel → wavelength mapping is strongly non-linear for a DVD** (sin θ up to 71°), so calibration offers
  at least a quadratic fit, and a cubic or a grating-equation model (**Proposed**) when there are enough lines.
- A DVD is a reflective disc: the transmission grating is the clear polycarbonate layer once the two halves
  are split and the metal layer is peeled off.

**Proposed:** a *grating* setting with presets (DVD 1351 l/mm, film 1000 l/mm, CD 625 l/mm, custom l/mm). It
gives the expected angle range, a first wavelength guess before calibration, and helps the automatic line
matching. The calibration always wins over the preset.

## 4. Camera resolution

The OV3660 is 3 MP, at most 2048×1536 (QXGA). Uncompressed RGB565 takes 2 bytes per pixel:

| Size | Pixels | One RGB565 frame |
|---|---|---|
| QXGA | 2048×1536 | 6.0 MB |
| UXGA | 1600×1200 | 3.7 MB |
| XGA | 1024×768 | 1.5 MB |
| SVGA | 800×600 | 0.9 MB |
| VGA | 640×480 | 0.6 MB |

The board has 8 MB of PSRAM, so QXGA fits only as a single buffer and will be slow. The resolution is a
setting in the app (brief §3). Spectral resolution will probably be limited by the slit width and the focus
rather than by the pixel count. **Open:** the default size, chosen after bring-up from the measured frame rate
and from whether the sensor can read only a window (a horizontal band) at full resolution (to verify on the board).

## 4b. Dimensions for the box (online sources, 2026-12-03; Jinhua says "for reference only")

The Jinhua #41395 board matches the Freenove FNK0085 layout (silkscreen, parts). No official PCB drawing
exists; "scaled" values come from Freenove's to-scale pinout drawing, about ±0.5 mm.

| Item | Value | Confidence |
|---|---|---|
| Board outline | 57.2 × 28.2 mm (clone: 57 × 28), PCB about 51 mm + module/antenna overhang about 6.2 mm (18 mm wide) | high / scaled |
| PCB thickness | 1.6 mm (assumed, not published) | low |
| Height | 15 mm with the 2 × 20 pin headers (2.54 mm pitch, row spacing 25.4 mm, pins down); about 5–6.5 mm without | medium / low |
| USB-C | both on the short edge opposite the antenna; centres ±5.2 mm (pinout) or ±6.5 mm (another enclosure) from the centreline: **sources disagree, slot made wide** | low |
| Buttons | RST left, BOOT right, about ±8.4 mm from centreline, about 12.5 mm from the USB edge | medium |
| Mounting holes | none: the board is held by its edges or headers | high |
| Camera connector | 24-pin FPC on top, centred, about 22.6 mm from the USB edge | medium |
| microSD | underside, position unknown | low |
| OV3660 module | 21 mm long, lens holder 8 × 8 mm, 5.35 mm tall, FPC neck 6 mm wide, connector tail 12.5 × 5 mm; lens barrel about 6 mm; EFL 3.4 mm, F2.4, 68° | high (Freenove drawing) |
| DVD | track pitch 0.74 ± 0.03 µm (ECMA-267), disc 120 mm, two 0.6 mm halves | high |

Sources: Freenove `Freenove_ESP32_S3_WROOM_Board` repository (pinout PNG, `Datasheet/OV3660`), Jinhua size image,
ECMA-267. The box keeps every one of these as a parameter, with generous clearance where confidence is low.

## 5. Settings in the app (Auto / Manual each, kept in NVS, exported as JSON)

From the brief §4.1, plus the proposals above:
1. Spectrum position (ROI): auto band detection / drag handles, optional tilt.
2. Exposure and gain: auto to 80–90 % of full scale without saturation / sliders.
3. Wavelength calibration: auto from a fluorescent lamp's lines / click a peak and type its wavelength.
4. **Proposed:** grating preset (§3) and resolution (§4).
5. Frame averaging, dark frame, response correction (brief §4.2).

## 6. Features

The full list is the brief §4 (measurement, analysis, data, demo mode) and §5 (UI). Milestones are the brief
§6. **Open:** what must work by the deadline and what can follow; the plan cannot be written before this.

## 7. Verification

- Without the board: native unit tests of the processing code (brief §7) and the whole app in demo mode in a
  desktop browser.
- With the board: user checks at each milestone, with precise things to observe.
- **Open:** one measured number with its method, for the website (course rule). For example the wavelength
  error of known fluorescent-lamp lines after calibration, or the FWHM of a laser line.

## 8. Open questions (summary, 2026-12-03)

Answered: everything is due today, the box model included (§2); measured numbers (§2); the resolution
setting is in the brief anyway.

1. **Optical arrangement A or B** (user's call): A = DVD piece flat on the lens, slit beam arriving at about
   48°; B = DVD piece perpendicular to the slit beam, camera turned about 48°. The demo models B. In both, the
   DVD tracks run parallel to the slit.
2. **Grating preset menu: keep or drop** (built; kept if the user has no opinion).
3. Calibration light: room light if fluorescent (lines visible in its reflection on a CD/DVD), else sunlight.
4. Camera field of view and windowed readout: measured at bring-up.
5. Slit material and slit distance: decided with the box.
6. Website wording: the user writes or approves it (impersonal, no em dashes).
