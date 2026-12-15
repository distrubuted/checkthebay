export const BAY_TZ = "America/Chicago";

// UTC offset (minutes) of the bay's time zone at a given instant.
export function tzOffsetMinutes(date, timeZone = BAY_TZ) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    timeZoneName: "longOffset",
  }).formatToParts(date);
  const tz = parts.find((p) => p.type === "timeZoneName")?.value || "GMT";
  const m = tz.match(/GMT([+-])(\d{2}):?(\d{2})?/);
  if (!m) return 0;
  const sign = m[1] === "-" ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3] || 0));
}

// Start of the local (Central) calendar day that contains `date`, as a UTC Date.
export function localDayStart(date = new Date(), timeZone = BAY_TZ) {
  const ymd = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
  const [y, mo, d] = ymd.split("-").map(Number);
  const guess = Date.UTC(y, mo - 1, d);
  const offset = tzOffsetMinutes(new Date(guess + 12 * 3600 * 1000), timeZone);
  return new Date(guess - offset * 60 * 1000);
}

// NOAA CO-OPS wants "yyyyMMdd HH:mm" (we always ask in GMT).
export function coopsDate(date) {
  const p = (n) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())} ${p(date.getUTCHours())}:${p(date.getUTCMinutes())}`;
}

// Parse "2026-12-15 07:49" (GMT) into epoch seconds.
export function parseCoopsTime(t) {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(t || "");
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) / 1000;
}

export const isoOrNull = (ms) => (ms == null ? null : new Date(ms).toISOString());
