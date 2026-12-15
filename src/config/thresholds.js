// Every go / caution / no-go threshold lives here so the backend and the app agree.
// /api/conditions returns this object as `thresholds` for the app to reuse.
export const THRESHOLDS = Object.freeze({
  // Sustained wind (kts). Gusts count as (gust - gustAllowanceKts).
  wind: Object.freeze({ goodMaxKts: 12, cautionMaxKts: 18 }),
  gustAllowanceKts: 5,
  // Wave height (ft).
  waves: Object.freeze({ goodMaxFt: 1.5, cautionMaxFt: 3 }),
  // Visibility (statute miles): shown under showBelowMi, caution under cautionBelowMi, no-go under noGoBelowMi.
  visibility: Object.freeze({ showBelowMi: 5, cautionBelowMi: 3, noGoBelowMi: 1 }),
  // A live reading older than this is treated as missing (value null, flagged stale).
  staleAfterMinutes: 90,
});

// Status names used by stations: good / caution / rough. Overall rating: good / caution / bad.
export const LEVELS = ["good", "caution", "rough"];
export const levelRank = (s) => Math.max(0, LEVELS.indexOf(s));
export const worstLevel = (...xs) => xs.filter((x) => LEVELS.includes(x)).reduce((a, b) => (levelRank(b) > levelRank(a) ? b : a), "good");

// Wind/wave status using the thresholds above.
export function bayStatus(windKts, waveFt, gustKts = null) {
  if (windKts == null && waveFt == null) return "unknown";
  const { wind, waves, gustAllowanceKts } = THRESHOLDS;
  const w = Math.max(windKts ?? 0, gustKts != null ? gustKts - gustAllowanceKts : 0);
  const h = waveFt ?? 0;
  if (w <= wind.goodMaxKts && h <= waves.goodMaxFt) return "good";
  if (w <= wind.cautionMaxKts && h <= waves.cautionMaxFt) return "caution";
  return "rough";
}

export function visibilityStatus(mi) {
  if (mi == null || !Number.isFinite(mi)) return null;
  const v = THRESHOLDS.visibility;
  if (mi < v.noGoBelowMi) return "rough";
  if (mi < v.cautionBelowMi) return "caution";
  return "good";
}
