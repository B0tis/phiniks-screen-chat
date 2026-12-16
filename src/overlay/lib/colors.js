// Color helpers: hex parsing, readable name colors, 7TV packed colors.

const TWITCH_DEFAULT_COLORS = [
  '#FF0000', '#0000FF', '#008000', '#B22222', '#FF7F50', '#9ACD32', '#FF4500',
  '#2E8B57', '#DAA520', '#D2691E', '#5F9EA0', '#1E90FF', '#FF69B4', '#8A2BE2', '#00FF7F',
];

export function hexToRgb(hex) {
  let h = String(hex || '').trim().replace(/^#/, '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (!/^[0-9a-f]{6}$/i.test(h)) return null;
  const n = parseInt(h, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function rgbToHex({ r, g, b }) {
  const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

export function hexToRgba(hex, alpha = 1) {
  const rgb = hexToRgb(hex) ?? { r: 0, g: 0, b: 0 };
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${Math.max(0, Math.min(1, alpha))})`;
}

/** Relative luminance (WCAG). */
export function luminance({ r, g, b }) {
  const ch = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

export function contrastRatio(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * Mixes `fg` with white (dark background) or black (light background) until
 * it reaches `minRatio` contrast against `bg`.
 */
export function ensureReadable(fgHex, bgHex, minRatio = 3.5) {
  const fg = hexToRgb(fgHex);
  const bg = hexToRgb(bgHex);
  if (!fg || !bg) return fgHex;
  if (contrastRatio(fg, bg) >= minRatio) return rgbToHex(fg);
  const target = luminance(bg) < 0.5 ? { r: 255, g: 255, b: 255 } : { r: 0, g: 0, b: 0 };
  for (let t = 0.1; t <= 1.0001; t += 0.1) {
    const mixed = {
      r: fg.r + (target.r - fg.r) * t,
      g: fg.g + (target.g - fg.g) * t,
      b: fg.b + (target.b - fg.b) * t,
    };
    if (contrastRatio(mixed, bg) >= minRatio) return rgbToHex(mixed);
  }
  return rgbToHex(target);
}

/** Twitch assigns one of 15 colors to users without a chosen color. */
export function defaultNameColor(login) {
  let hash = 0;
  for (const ch of String(login || '')) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return TWITCH_DEFAULT_COLORS[hash % TWITCH_DEFAULT_COLORS.length];
}

/** 7TV stores colors as signed 32-bit RGBA integers. */
export function sevenTvColor(value) {
  if (value === null || value === undefined) return null;
  const n = value >>> 0;
  const r = (n >>> 24) & 255;
  const g = (n >>> 16) & 255;
  const b = (n >>> 8) & 255;
  const a = (n & 255) / 255;
  return `rgba(${r}, ${g}, ${b}, ${Number(a.toFixed(3))})`;
}
