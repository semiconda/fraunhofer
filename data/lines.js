// Fraunhofer: reference lines in nm (air wavelengths, NIST Atomic Spectra Database values, rounded).
// A script rather than lines.json so the app also works when opened from disk (no fetch on file://).
window.LINES = {
  // Emission lines shown as an overlay to identify a source.
  library: {
    H: [410.17, 434.05, 486.13, 656.28],
    He: [447.15, 471.31, 492.19, 501.57, 587.56, 667.82, 706.52],
    Na: [589.00, 589.59],
    Hg: [404.66, 435.83, 546.07, 576.96, 579.07],
    Ne: [585.25, 588.19, 594.48, 603.00, 607.43, 609.62, 614.31, 616.36, 621.73, 626.65, 630.48, 633.44,
      638.30, 640.22, 650.65, 659.90, 692.95, 703.24],
  },
  // Sources for automatic calibration. kind: 'emission' (bright lines) or 'absorption' (dark lines).
  calibration: {
    cfl: {
      name: 'Fluorescent lamp (Hg + phosphors)', kind: 'emission',
      lines: [404.66, 435.83, 487.7, 542.4, 546.07, 577.0, 579.07, 611.6],
    },
    sun: {
      name: 'Sunlight (Fraunhofer lines)', kind: 'absorption',
      // Ca K, H; G (Fe/Ca); F (H beta); b (Mg); D (Na); C (H alpha); B (O2, telluric).
      lines: [393.37, 396.85, 430.79, 486.13, 517.27, 518.36, 589.00, 589.59, 656.28, 686.72],
    },
  },
  // Names for the Fraunhofer lines, shown on the chart in sunlight.
  fraunhofer: { 393.37: 'K', 396.85: 'H', 430.79: 'G', 486.13: 'F', 517.27: 'b2', 518.36: 'b1', 527.04: 'E',
    589.00: 'D2', 589.59: 'D1', 656.28: 'C', 686.72: 'B', 759.37: 'A' },
  // Gratings (lines per mm) for the angle hint and the uncalibrated first guess.
  gratings: { dvd: { name: 'DVD (0.74 µm)', lpmm: 1351 }, film1000: { name: 'Film 1000 lines/mm', lpmm: 1000 },
    film500: { name: 'Film 500 lines/mm', lpmm: 500 }, cd: { name: 'CD (1.6 µm)', lpmm: 625 } },
};
