/* Paletas de color.
 *
 * La idea: un tema es solo un TONO (hue) y una saturación; el resto de la
 * paleta se deriva con luminosidades fijas. Así cualquier color que elija el
 * usuario mantiene el contraste: no puede dejar la app ilegible.
 */

export const PRESETS = [
  { id: 'default', name: 'Cuánto', hue: 189, sat: 82 },
  { id: 'aurora', name: 'Aurora', hue: 268, sat: 78 },
  { id: 'oceano', name: 'Océano', hue: 214, sat: 82 },
  { id: 'menta', name: 'Menta', hue: 158, sat: 68 },
  { id: 'fuego', name: 'Fuego', hue: 20, sat: 84 },
  { id: 'rosa', name: 'Rosa', hue: 332, sat: 76 },
  { id: 'ambar', name: 'Ámbar', hue: 42, sat: 88 }
];

/** Variables que se tocan al aplicar un tema. */
export const PALETTE_KEYS = [
  '--bg', '--surface', '--surface-2', '--surface-3', '--surface-4', '--surface-5',
  '--line', '--line-soft', '--accent', '--accent-2', '--accent-ink',
  '--accent-rgb', '--accent-soft', '--bg-glow-1', '--bg-glow-2'
];

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

export function hslToRgb(h, s, l) {
  const hh = ((Number(h) % 360) + 360) % 360;
  const ss = clamp(Number(s) || 0, 0, 100) / 100;
  const ll = clamp(Number(l) || 0, 0, 100) / 100;

  const c = (1 - Math.abs(2 * ll - 1)) * ss;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = ll - c / 2;

  const seg = Math.floor(hh / 60) % 6;
  const rgb = [
    [c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]
  ][seg];

  return rgb.map((v) => Math.round((v + m) * 255));
}

const hex2 = (n) => n.toString(16).padStart(2, '0');

export function rgbToHex(rgb) {
  const [r, g, b] = rgb;
  return `#${hex2(r)}${hex2(g)}${hex2(b)}`.toUpperCase();
}

export function hslHex(h, s, l) {
  return rgbToHex(hslToRgb(h, s, l));
}

export function hexToRgb(hex) {
  const clean = String(hex || '').replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  if (!/^[0-9a-f]{6}$/i.test(full)) return [34, 211, 238];
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16)
  ];
}

export function rgbToHsl(rgb) {
  const [r, g, b] = rgb.map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;

  if (!d) return { h: 0, s: 0, l: Math.round(l * 100) };

  const s = d / (1 - Math.abs(2 * l - 1));
  let h;
  if (max === r) h = 60 * (((g - b) / d) % 6);
  else if (max === g) h = 60 * ((b - r) / d + 2);
  else h = 60 * ((r - g) / d + 4);

  return { h: Math.round(((h % 360) + 360) % 360), s: Math.round(s * 100), l: Math.round(l * 100) };
}

/** Luminancia relativa (WCAG). */
export function luminance(rgb) {
  const f = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
}

/** Contraste entre dos colores (1 a 21). */
export function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

/** Color de texto legible sobre un fondo. */
export function inkFor(rgb) {
  return contrast(rgb, [0, 0, 0]) >= contrast(rgb, [255, 255, 255]) ? '#06121A' : '#FFFFFF';
}

/** Qué tono y saturación usar según los ajustes. */
export function resolvePalette(settings) {
  const id = settings?.palette || 'default';

  if (id === 'custom') {
    const rgb = hexToRgb(settings?.customColor);
    const { h, s } = rgbToHsl(rgb);
    return { id, hue: h, sat: s };
  }

  const preset = PRESETS.find((p) => p.id === id) || PRESETS[0];
  return { id: preset.id, hue: preset.hue, sat: preset.sat };
}

/**
 * Elige el acento y su texto garantizando contraste.
 *
 * Algunos tonos (violetas, por ejemplo) caen justo en el punto donde ni el
 * negro ni el blanco llegan a 4.5:1. Ahí se aclara u oscurece el acento de a
 * poco hasta que uno de los dos sobra. Así cualquier color elegido se lee.
 */
export function pickAccent(h, s, mode) {
  let l = mode === 'light' ? 38 : 62;

  for (let i = 0; i < 14; i++) {
    const rgb = hslToRgb(h, s, l);
    const ink = inkFor(rgb);
    const inkRgb = ink === '#FFFFFF' ? [255, 255, 255] : [6, 18, 26];

    if (contrast(inkRgb, rgb) >= 4.6) {
      return { hex: rgbToHex(rgb), rgb, ink, l };
    }
    l += mode === 'light' ? -1.6 : 1.6;
    l = clamp(l, 20, 84);
  }

  const rgb = hslToRgb(h, s, l);
  return { hex: rgbToHex(rgb), rgb, ink: inkFor(rgb), l };
}

/** Luminosidades fijas: el contraste no depende del color elegido. */
export function paletteFor(settings, mode = 'dark') {
  const { id, hue, sat } = resolvePalette(settings);
  if (id === 'default') return null;

  const h = ((Number(hue) || 0) % 360 + 360) % 360;
  const s = clamp(Number(sat) || 0, 0, 100);
  const light = mode === 'light';

  const accentS = clamp(s, light ? 45 : 55, 92);
  const accent = pickAccent(h, accentS, mode);
  const glow = `rgba(${accent.rgb.join(', ')}, .10)`;
  const glow2 = `rgba(${hslToRgb(h + 48, accentS * 0.8, light ? 55 : 65).join(', ')}, ${light ? '.08' : '.06'})`;

  if (light) {
    return {
      '--bg': hslHex(h, clamp(s * 0.45, 18, 45), 97),
      '--surface': '#FFFFFF',
      '--surface-2': hslHex(h, clamp(s * 0.3, 12, 35), 97),
      '--surface-3': hslHex(h, clamp(s * 0.25, 10, 30), 92),
      '--surface-4': hslHex(h, clamp(s * 0.2, 8, 26), 88),
      '--surface-5': hslHex(h, clamp(s * 0.2, 8, 24), 84),
      '--line': hslHex(h, clamp(s * 0.22, 10, 28), 88),
      '--line-soft': hslHex(h, clamp(s * 0.25, 12, 32), 93),
      '--accent': accent.hex,
      '--accent-2': hslHex(h, accentS, accent.l + 10),
      '--accent-ink': accent.ink,
      '--accent-rgb': accent.rgb.join(', '),
      '--accent-soft': `rgba(${accent.rgb.join(', ')}, .12)`,
      '--bg-glow-1': glow,
      '--bg-glow-2': glow2
    };
  }

  return {
    '--bg': hslHex(h, clamp(s * 0.25, 6, 22), 6),
    '--surface': hslHex(h, clamp(s * 0.22, 6, 20), 10),
    '--surface-2': hslHex(h, clamp(s * 0.2, 5, 18), 13),
    '--surface-3': hslHex(h, clamp(s * 0.18, 5, 16), 16),
    '--surface-4': hslHex(h, clamp(s * 0.16, 4, 15), 20),
    '--surface-5': hslHex(h, clamp(s * 0.16, 4, 14), 24),
    '--line': hslHex(h, clamp(s * 0.18, 5, 16), 19),
    '--line-soft': hslHex(h, clamp(s * 0.16, 5, 15), 15),
    '--accent': accent.hex,
    '--accent-2': hslHex(h, accentS, accent.l + 10),
    '--accent-ink': accent.ink,
    '--accent-rgb': accent.rgb.join(', '),
    '--accent-soft': `rgba(${accent.rgb.join(', ')}, .14)`,
    '--bg-glow-1': glow,
    '--bg-glow-2': glow2
  };
}

/** Color de muestra para el selector (el acento real del tema, en ese modo). */
export function swatchFor(preset, mode = 'dark') {
  if (preset.id === 'default') return mode === 'light' ? '#0891A8' : '#22D3EE';
  return pickAccent(preset.hue, clamp(preset.sat, 55, 92), mode).hex;
}
