// NOAA CO-OPS (Tides & Currents) — free, no key.
// Docs: https://api.tidesandcurrents.noaa.gov/api/prod/
import { fetchJson } from "../lib/http.js";
import { coopsDate, parseCoopsTime } from "../lib/time.js";
import { num } from "../lib/units.js";

const BASE = "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter";

function buildUrl(params) {
  const q = new URLSearchParams({
    application: "checkthebay",
    format: "json",
    units: "english",
    time_zone: "gmt",
    ...params,
  });
  return `${BASE}?${q}`;
}

async function get(params) {
  const data = await fetchJson(buildUrl(params));
  if (data?.error) throw new Error(`CO-OPS ${params.product} ${params.station}: ${data.error.message}`);
  return data;
}

/**
 * Tide predictions between two Dates.
 * interval: "hilo" (highs/lows), "h" (hourly) or "6" (6-minute).
 * Returns [{ t: epochSeconds, v: feet, type?: "High"|"Low" }]
 */
export async function getPredictions(station, { begin, end, interval = "hilo", datum = "MLLW" }) {
  const data = await get({
    product: "predictions",
    station,
    datum,
    interval,
    begin_date: coopsDate(begin),
    end_date: coopsDate(end),
  });
  return (data.predictions || [])
    .map((p) => ({
      t: parseCoopsTime(p.t),
      v: num(p.v),
      ...(p.type ? { type: p.type === "H" ? "High" : "Low" } : {}),
    }))
    .filter((p) => p.t !== null && p.v !== null);
}

/**
 * Latest observation for a sensor product (water_level, water_temperature,
 * air_temperature, air_pressure, wind). Returns null if the station has no data.
 * English units: ft, °F, mb, knots.
 */
export async function getLatest(station, product, { datum = "MLLW" } = {}) {
  const params = { product, station, date: "latest" };
  if (product === "water_level") params.datum = datum;
  let data;
  try {
    data = await get(params);
  } catch (err) {
    if (/No data was found/i.test(err.message)) return null;
    throw err;
  }
  const row = data?.data?.[0];
  if (!row) return null;
  const t = parseCoopsTime(row.t);
  if (product === "wind") {
    return { t, speedKts: num(row.s), dirDeg: num(row.d), dirText: row.dr || null, gustKts: num(row.g) };
  }
  return { t, value: num(row.v) };
}
