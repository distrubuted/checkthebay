// Tides from NOAA CO-OPS harmonic predictions (replaces the paid WorldTides API).
// Output shape matches what the CheckTheBay app already consumes:
//   { updatedAt, station, currentHeight, nextHigh, nextLow, extremes[], hourly[] }
// with extremes { type: "High"|"Low", height, timestamp (epoch s) } and hourly { dt, height }.
import { DEFAULT_TIDE_STATION, OBSERVED_WATER_LEVEL_STATION, TIDE_STATIONS } from "../config/stations.js";
import { cached } from "../lib/cache.js";
import { round } from "../lib/units.js";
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

export function resolveTideStation({ station, lat, lon } = {}) {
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

// Predictions are deterministic, so cache a wide window for hours and slice per request.
async function loadSeries(stationId) {
  return cached(`tides:${stationId}`, 3 * 3600 * 1000, async () => {
    const now = Date.now();
    const begin = new Date(now - 30 * HOUR * 1000);
    const end = new Date(now + 4 * 24 * HOUR * 1000);
    const [hilo, hourly] = await Promise.all([
      coops.getPredictions(stationId, { begin, end, interval: "hilo" }),
      coops.getPredictions(stationId, { begin, end, interval: "h" }),
    ]);
    if (!hilo.length || !hourly.length) throw new Error(`No tide predictions for ${stationId}`);
    return { hilo, hourly, fetchedAt: new Date(now).toISOString() };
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
  return {
    ok: true,
    updatedAt: new Date(nowSec * 1000).toISOString(),
    source: "NOAA CO-OPS tide predictions",
    station: station.name,
    stationId: station.id,
    datum: "MLLW",
    units: "ft",
    currentHeight: round(current, 2),
    trend: next ? (next.type === "High" ? "rising" : "falling") : null,
    nextHigh,
    nextLow,
    extremes,
    hourly,
  };
}

async function getObservedWaterLevel() {
  const s = OBSERVED_WATER_LEVEL_STATION;
  return cached(`coops:${s.id}:water_level`, 5 * 60 * 1000, () => coops.getLatest(s.id, "water_level"))
    .then((r) => (r ? { stationId: s.id, station: s.name, heightFt: r.value, observedAt: new Date(r.t * 1000).toISOString() } : null))
    .catch(() => null);
}

export async function getTides(query = {}) {
  const station = resolveTideStation(query);
  const [series, observed] = await Promise.all([loadSeries(station.id), getObservedWaterLevel()]);
  return { ...buildTideSnapshot(series, station), observed };
}
