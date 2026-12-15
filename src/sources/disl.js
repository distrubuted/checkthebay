// Dauphin Island Sea Lab ARCOS API (api.disl.edu) — free, but requires an API key
// (X-API-Key header). Set DISL_API_KEY to enable; without it we fall back to the
// subset of ARCOS data DISL publishes through NDBC (wind / air temp / pressure).
//
// Units per https://www.disl.edu/arcos/#parameters:
//   met: airtemp1 °C, windspeed1 knots, winddir1 °, bar_pressure1 inHg, relhumid1_avg %
//   hyd: watertemp1_avg °C, salinity1_avg PSU, depth1_avg m, dis_oxy2_avg mg/L,
//        dis_oxy1_avg %, turbidity1_avg FNU
import { fetchJson } from "../lib/http.js";

const BASE = "https://api.disl.edu/arcos";

export function dislEnabled() {
  return Boolean(process.env.DISL_API_KEY);
}

function parseTs(ts) {
  if (!ts) return null;
  // Timestamps are UTC; tolerate a missing zone designator.
  const ms = Date.parse(/[zZ]|[+-]\d{2}:?\d{2}$/.test(ts) ? ts : `${ts}Z`);
  return Number.isFinite(ms) ? ms : null;
}

/** Rows for one station ("di", "mb", …) and type ("met" | "hyd"), newest first. */
export async function readStation(code, type, { hours = 6 } = {}) {
  if (!dislEnabled()) return [];
  const start = new Date(Date.now() - hours * 3600 * 1000).toISOString().slice(0, 19);
  const url = `${BASE}/read?station=${code}&params=${type}&start=${start}`;
  const data = await fetchJson(url, { headers: { "X-API-Key": process.env.DISL_API_KEY } });
  return (data?.data || [])
    .map((r) => ({ ...r, time: parseTs(r.ts) }))
    .filter((r) => r.time !== null)
    .sort((a, b) => b.time - a.time);
}

export async function getStationsMeta() {
  return fetchJson(`${BASE}/stations/meta`);
}
