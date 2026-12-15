// Tides from NOAA CO-OPS harmonic predictions (replaces the paid WorldTides API).
// Output shape matches what the CheckTheBay app already consumes:
//   { updatedAt, station, currentHeight, nextHigh, nextLow, extremes[], hourly[] }
// with extremes { type: "High"|"Low", height, timestamp (epoch s) } and hourly { dt, height }.
import { BAY_CENTER, DEFAULT_TIDE_STATION, TIDE_STATIONS } from "../config/stations.js";
import { resolveLocation } from "../config/locations.js";
import { THRESHOLDS } from "../config/thresholds.js";
import { cached } from "../lib/cache.js";
import { localDayStart } from "../lib/time.js";
import { round } from "../lib/units.js";
import { getSun } from "../sources/astro.js";
import * as coops from "../sources/coops.js";

const HOUR = 3600;

function distanceKm(a, b) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

export function resolveTideStation({ station, lat, lon, location } = {}) {
  if (!station && location) station = resolveLocation(location).tideStation;
  if (station) {
    const known = TIDE_STATIONS.find((s) => s.id === String(station));
    if (known) return known;
    if (/^\d{7}$/.test(String(station))) return { id: String(station), name: `NOAA ${station}` };
  }
  const la = Number(lat);
  const lo = Number(lon);
  if (Number.isFinite(la) && Number.isFinite(lo)) {
    return TIDE_STATIONS.reduce((best, s) =>
      distanceKm({ lat: la, lon: lo }, s) < distanceKm({ lat: la, lon: lo }, best) ? s : best
    );
  }
  return TIDE_STATIONS.find((s) => s.id === DEFAULT_TIDE_STATION);
}

// Predictions are deterministic, so cache a wide window and slice per request.
// The window is anchored to the bay's local (America/Chicago) calendar day:
// from the start of yesterday to the end of the day after tomorrow + 1, so "today"
// is always complete no matter what time it is in UTC.
async function loadSeries(stationId, now = Date.now()) {
  const today = localDayStart(new Date(now));
  const begin = localDayStart(new Date(today.getTime() - 12 * HOUR * 1000));
  const end = new Date(today.getTime() + 4 * 24 * HOUR * 1000);
  return cached(`tides:${stationId}:${today.toISOString()}`, 6 * 3600 * 1000, async () => {
    const [hilo, hourly] = await Promise.all([
      coops.getPredictions(stationId, { begin, end, interval: "hilo" }),
      coops.getPredictions(stationId, { begin, end, interval: "h" }),
    ]);
    if (!hilo.length || !hourly.length) throw new Error(`No tide predictions for ${stationId}`);
    return { hilo, hourly, fetchedAt: new Date(now).toISOString(), dayStart: today.getTime() / 1000 };
  }, { staleMaxMs: 48 * 3600 * 1000 });
}

/** Linear interpolation on the hourly series. */
export function interpolateHeight(hourly, tSec) {
  for (let i = 0; i < hourly.length - 1; i += 1) {
    const a = hourly[i];
    const b = hourly[i + 1];
    if (a.t <= tSec && tSec <= b.t) {
      const f = (tSec - a.t) / (b.t - a.t || 1);
      return a.v + (b.v - a.v) * f;
    }
  }
  return null;
}

export function buildTideSnapshot(series, station, nowSec = Date.now() / 1000) {
  const extremes = series.hilo
    .filter((e) => e.t >= nowSec - 12 * HOUR && e.t <= nowSec + 48 * HOUR)
    .map((e) => ({ type: e.type, height: round(e.v, 2), timestamp: e.t, time: new Date(e.t * 1000).toISOString() }));
  const hourStart = Math.floor(nowSec / HOUR) * HOUR;
  const hourly = series.hourly
    .filter((h) => h.t >= hourStart - 6 * HOUR && h.t <= hourStart + 30 * HOUR)
    .map((h) => ({ dt: h.t, height: round(h.v, 2) }));
  const upcoming = series.hilo.filter((e) => e.t > nowSec);
  const fmt = (e) =>
    e ? { type: e.type, height: round(e.v, 2), timestamp: e.t, time: new Date(e.t * 1000).toISOString() } : null;
  const nextHigh = fmt(upcoming.find((e) => e.type === "High"));
  const nextLow = fmt(upcoming.find((e) => e.type === "Low"));
  const next = upcoming[0];
  const current = interpolateHeight(series.hourly, nowSec);
  const dayStart = localDayStart(new Date(nowSec * 1000)).getTime() / 1000;
  const dayEnd = localDayStart(new Date((dayStart + 36 * HOUR) * 1000)).getTime() / 1000;
  const today = series.hilo
    .filter((e) => e.t >= dayStart && e.t < dayEnd)
    .map((e) => ({ type: e.type, height: round(e.v, 2), timestamp: e.t, time: new Date(e.t * 1000).toISOString() }));
  return {
    ok: true,
    updatedAt: new Date(nowSec * 1000).toISOString(),
    source: "NOAA CO-OPS tide predictions",
    station: station.name,
    stationId: station.id,
    stationLabel: `${station.name} (NOAA ${station.id})`,
    datum: "MLLW",
    units: "ft",
    timeZone: "America/Chicago",
    // Predicted (harmonic) height right now — not a measurement.
    currentHeight: round(current, 2),
    predictedNow: round(current, 2),
    trend: next ? (next.type === "High" ? "rising" : "falling") : null,
    nextHigh,
    nextLow,
    today,
    extremes,
    hourly,
  };
}

// Live gauge reading at the SAME station (MLLW), compared with the prediction for the same minute.
// Many stations (e.g. Point Clear) are prediction-only; then observed.available is false.
export async function getObservedWaterLevel(station, series, nowMs = Date.now()) {
  const none = (reason) => ({ available: false, stationId: station.id, station: station.name, reason });
  let r;
  try {
    r = await cached(`coops:${station.id}:water_level`, 5 * 60 * 1000, () => coops.getLatest(station.id, "water_level"));
  } catch {
    return none("Water level gauge did not respond");
  }
  if (!r || r.value == null || r.t == null) return none("No live water level gauge at this station (predictions only)");
  const ageMinutes = Math.round((nowMs / 1000 - r.t) / 60);
  const observedAt = new Date(r.t * 1000).toISOString();
  if (ageMinutes > THRESHOLDS.staleAfterMinutes) {
    return { ...none(`Last gauge reading is ${ageMinutes} min old`), stale: true, lastObservedAt: observedAt };
  }
  const predicted = series ? interpolateHeight(series.hourly, r.t) : null;
  const diff = predicted == null ? null : r.value - predicted;
  return {
    available: true,
    stationId: station.id,
    station: station.name,
    datum: "MLLW",
    units: "ft",
    heightFt: round(r.value, 2),
    observedAt,
    ageMinutes,
    predictedFt: round(predicted, 2),
    differenceFt: round(diff, 2),
    // e.g. "Running 0.4 ft above predicted"
    differenceText:
      diff == null ? null
        : Math.abs(diff) < 0.05 ? "Running on prediction"
          : `Running ${Math.abs(diff).toFixed(1)} ft ${diff > 0 ? "above" : "below"} predicted`,
  };
}

export async function getTides(query = {}) {
  const station = resolveTideStation(query);
  const series = await loadSeries(station.id);
  const observed = await getObservedWaterLevel(station, series);
  const known = TIDE_STATIONS.find((s) => s.id === station.id);
  const sun = getSun(known?.lat ?? BAY_CENTER.lat, known?.lon ?? BAY_CENTER.lon);
  const location = query.location ? resolveLocation(query.location) : null;
  return {
    ...buildTideSnapshot(series, station),
    observed,
    sun,
    ...(location ? { location: { id: location.id, name: location.name } } : {}),
  };
}

export { DEFAULT_TIDE_STATION };