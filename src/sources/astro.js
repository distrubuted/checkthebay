// Sun & moon computed locally (suncalc) — no API needed.
import SunCalc from "suncalc";
import { localDayStart } from "../lib/time.js";
import { round } from "../lib/units.js";

const DAY = 24 * 3600 * 1000;

export function moonPhaseName(phase) {
  // phase: 0 = new, 0.25 = first quarter, 0.5 = full, 0.75 = last quarter
  if (phase < 0.0339 || phase >= 0.9661) return "New Moon";
  if (phase < 0.2161) return "Waxing Crescent";
  if (phase < 0.2839) return "First Quarter";
  if (phase < 0.4661) return "Waxing Gibbous";
  if (phase < 0.5339) return "Full Moon";
  if (phase < 0.7161) return "Waning Gibbous";
  if (phase < 0.7839) return "Last Quarter";
  return "Waning Crescent";
}

// Rise/set events inside the bay's local calendar day. SunCalc works per UTC day,
// so collect events from the neighbouring UTC days and keep those in the window.
function moonEventsForLocalDay(dayStart, lat, lon) {
  const end = dayStart.getTime() + DAY;
  const rises = [];
  const sets = [];
  for (let d = -1; d <= 1; d += 1) {
    const t = SunCalc.getMoonTimes(new Date(dayStart.getTime() + d * DAY), lat, lon, true);
    if (t.rise) rises.push(t.rise.getTime());
    if (t.set) sets.push(t.set.getTime());
  }
  const pick = (arr) => {
    const inDay = [...new Set(arr)].filter((x) => x >= dayStart.getTime() && x < end).sort();
    return inDay.length ? new Date(inDay[0]).toISOString() : null;
  };
  return { moonrise: pick(rises), moonset: pick(sets) };
}

export function getMoon(lat, lon, now = new Date()) {
  const illum = SunCalc.getMoonIllumination(now);
  const dayStart = localDayStart(now);
  return {
    phase: moonPhaseName(illum.phase),
    phaseFraction: round(illum.phase, 3),
    illumination: Math.round(illum.fraction * 100),
    ...moonEventsForLocalDay(dayStart, lat, lon),
    updatedAt: now.toISOString(),
  };
}

export function getSun(lat, lon, now = new Date()) {
  // Ask for local noon so SunCalc returns the right local day's events.
  const noon = new Date(localDayStart(now).getTime() + 12 * 3600 * 1000);
  const t = SunCalc.getTimes(noon, lat, lon);
  const iso = (d) => (d && !Number.isNaN(d.getTime()) ? d.toISOString() : null);
  return {
    sunrise: iso(t.sunrise),
    sunset: iso(t.sunset),
    civilDawn: iso(t.dawn),
    civilDusk: iso(t.dusk),
    solarNoon: iso(t.solarNoon),
  };
}
