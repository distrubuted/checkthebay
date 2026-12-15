export const round = (v, digits = 1) => {
  if (v === null || v === undefined || Number.isNaN(v)) return null;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};

export const cToF = (c) => (c == null ? null : (c * 9) / 5 + 32);
export const msToKts = (ms) => (ms == null ? null : ms * 1.943844);
export const kmhToKts = (kmh) => (kmh == null ? null : kmh * 0.539957);
export const mToFt = (m) => (m == null ? null : m * 3.28084);
export const hPaToInHg = (hpa) => (hpa == null ? null : hpa * 0.0295300);
export const paToInHg = (pa) => (pa == null ? null : pa * 0.000295300);
export const mToMiles = (m) => (m == null ? null : m * 0.000621371);

const CARDINALS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];

export function toCardinal(deg) {
  if (deg === null || deg === undefined || Number.isNaN(deg)) return null;
  return CARDINALS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
}

export function fromCardinal(text) {
  if (!text || typeof text !== "string") return null;
  const idx = CARDINALS.indexOf(text.trim().toUpperCase());
  return idx === -1 ? null : idx * 22.5;
}

export function num(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// Thresholds live in config/thresholds.js.
export { bayStatus } from "../config/thresholds.js";
