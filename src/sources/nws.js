// National Weather Service API (api.weather.gov) — free, no key, needs a User-Agent.
import { fetchJson } from "../lib/http.js";
import { cToF, kmhToKts, mToMiles, paToInHg, round, toCardinal } from "../lib/units.js";

const BASE = "https://api.weather.gov";

function qv(q) {
  return q && typeof q === "object" ? q.value ?? null : null;
}

// NWS quantities carry a unitCode; convert to °F / kts / mi / inHg.
function tempF(q) {
  const v = qv(q);
  if (v == null) return null;
  return /degF/.test(q.unitCode || "") ? v : cToF(v);
}
function speedKts(q) {
  const v = qv(q);
  if (v == null) return null;
  const unit = q.unitCode || "";
  if (/km_h/.test(unit)) return kmhToKts(v);
  if (/m_s/.test(unit)) return v * 1.943844;
  if (/kn|kt/.test(unit)) return v;
  return kmhToKts(v);
}

export async function getLatestObservation(stationId) {
  const data = await fetchJson(`${BASE}/stations/${stationId}/observations/latest`);
  const p = data?.properties || {};
  const temperatureF = tempF(p.temperature);
  const heat = tempF(p.heatIndex);
  const chill = tempF(p.windChill);
  const dir = qv(p.windDirection);
  return {
    station: stationId,
    stationName: p.stationName || null,
    observedAt: p.timestamp || null,
    conditions: p.textDescription || null,
    temperatureF: round(temperatureF, 0),
    feelsLikeF: round(heat ?? chill ?? temperatureF, 0),
    dewpointF: round(tempF(p.dewpoint), 0),
    humidity: round(qv(p.relativeHumidity), 0),
    visibilityMi: round(mToMiles(qv(p.visibility)), 1),
    pressureInHg: round(paToInHg(qv(p.barometricPressure)), 2),
    windKts: round(speedKts(p.windSpeed), 1),
    gustKts: round(speedKts(p.windGust), 1),
    windDirDeg: dir,
    windDirText: toCardinal(dir),
  };
}

const pointCache = new Map();
async function getPoint(lat, lon) {
  const key = `${lat},${lon}`;
  if (!pointCache.has(key)) {
    const data = await fetchJson(`${BASE}/points/${lat},${lon}`);
    pointCache.set(key, data.properties);
  }
  return pointCache.get(key);
}

export async function getHourlyForecast(lat, lon) {
  const point = await getPoint(lat, lon);
  const data = await fetchJson(point.forecastHourly);
  return (data?.properties?.periods || []).map((p) => ({
    startTime: p.startTime,
    temperatureF: p.temperatureUnit === "C" ? round(cToF(p.temperature), 0) : p.temperature,
    humidity: qv(p.relativeHumidity),
    windText: p.windSpeed,
    windDirText: p.windDirection,
    shortForecast: p.shortForecast,
  }));
}

/** Marine zone forecast (e.g. GMZ631 Southern Mobile Bay). */
export async function getMarineZoneForecast(zone) {
  const data = await fetchJson(`${BASE}/zones/forecast/${zone}/forecast`);
  const p = data?.properties || {};
  return {
    zone,
    issuedAt: p.updated || null,
    periods: (p.periods || []).map((x) => ({ name: x.name, text: x.detailedForecast })),
  };
}

/** Active alerts for a set of zones and/or a point. Deduplicated by id. */
export async function getActiveAlerts({ zones = [], point = null }) {
  const urls = [];
  if (zones.length) urls.push(`${BASE}/alerts/active?zone=${zones.join(",")}`);
  if (point) urls.push(`${BASE}/alerts/active?point=${point.lat},${point.lon}`);
  const results = await Promise.all(urls.map((u) => fetchJson(u)));
  const seen = new Map();
  for (const r of results) {
    for (const f of r?.features || []) {
      const a = f.properties;
      if (!a || seen.has(a.id)) continue;
      seen.set(a.id, {
        id: a.id,
        event: a.event,
        headline: a.headline,
        severity: a.severity,
        urgency: a.urgency,
        areas: a.areaDesc,
        zones: a.geocode?.UGC || (a.affectedZones || []).map((z) => String(z).split("/").pop()),
        expires: a.expires || null,
        onset: a.onset || a.effective,
        ends: a.ends || a.expires,
        description: a.description,
        instruction: a.instruction,
      });
    }
  }
  return [...seen.values()];
}

/**
 * Pull a wave height range (feet) out of NWS marine forecast text, across the whole
 * waves/seas sentence: "Waves 1 foot or less, then around 2 feet after midnight" → { minFt: 0, maxFt: 2 },
 * "Waves 1 to 2 feet" → { 1, 2 }, "Seas 3 to 5 feet" → { 3, 5 }.
 */
export function parseWaveHeight(text) {
  if (!text) return null;
  const t = text.toLowerCase();
  const m = t.match(/(?:waves|seas)\b[^.]*/);
  if (!m) return null;
  const sentence = m[0];
  const nums = [];
  let min = Infinity;
  for (const x of sentence.matchAll(/(?:(\d+(?:\.\d+)?)\s+to\s+)?(\d+(?:\.\d+)?)\s+f(?:ee|oo)t(\s+or\s+less)?|less than\s+(\d+(?:\.\d+)?)\s+f(?:ee|oo)t/g)) {
    if (x[4] != null) { nums.push(Number(x[4])); min = 0; continue; }
    const hi = Number(x[2]);
    const lo = x[3] ? 0 : x[1] != null ? Number(x[1]) : hi;
    nums.push(hi);
    min = Math.min(min, lo);
  }
  if (!nums.length) return null;
  return { minFt: min, maxFt: Math.max(...nums) };
}

const DIRS = {
  north: "N", northeast: "NE", east: "E", southeast: "SE", south: "S", southwest: "SW", west: "W", northwest: "NW",
  variable: "VRB",
};

/**
 * "Northwest winds 10 to 15 knots with gusts up to 20 knots, increasing to 15 to 20 knots late"
 *   → { minKts: 10, maxKts: 20, gustKts: 20, direction: "NW" }
 * maxKts is the highest speed mentioned in the period ("increasing to", "becoming").
 */
export function parseForecastWind(text) {
  if (!text) return null;
  const t = text.toLowerCase();
  const windStart = t.search(/winds?\b/);
  if (windStart === -1) return null;
  // Wind sentence(s): up to the first sentence that talks about waves/seas/chop.
  const windText = t.slice(Math.max(0, windStart - 30)).split(/\.\s+(?=(?:waves|seas|bay waters|a (?:light|moderate)|light chop|choppy|smooth|rough|protected))/)[0];
  const speeds = [];
  let first = null;
  for (const m of windText.matchAll(/(\d+)\s+to\s+(\d+)\s+knots|(?:around|near|up to)\s+(\d+)\s+knots|(\d+)\s+knots/g)) {
    // Skip the gust clause.
    const before = windText.slice(Math.max(0, m.index - 16), m.index);
    if (/gusts?\s+(?:up\s+)?(?:to\s+)?(?:around\s+)?$/.test(before)) continue;
    const lo = Number(m[1] ?? m[3] ?? m[4]);
    const hi = Number(m[2] ?? m[3] ?? m[4]);
    if (!first) first = { lo, hi };
    speeds.push(lo, hi);
  }
  if (!first) return null;
  const gusts = [...windText.matchAll(/gusts?\s+(?:up\s+)?to\s+(?:around\s+)?(\d+)\s+knots/g)].map((m) => Number(m[1]));
  const dirMatch = t.match(/\b(north|northeast|east|southeast|south|southwest|west|northwest|variable)\s+winds?\b/);
  return {
    minKts: first.lo,
    maxKts: Math.max(...speeds),
    gustKts: gusts.length ? Math.max(...gusts) : null,
    direction: dirMatch ? DIRS[dirMatch[1]] : null,
  };
}

/** Bay chop wording from a marine forecast: "Choppy", "A moderate chop", "Light chop", "Smooth", "Rough". */
export function parseChop(text) {
  if (!text) return null;
  const t = text.toLowerCase();
  const order = [
    [/very rough/, "very rough"],
    [/\brough\b/, "rough"],
    [/choppy/, "choppy"],
    [/moderate chop/, "moderate chop"],
    [/light chop/, "light chop"],
    [/\bsmooth\b/, "smooth"],
  ];
  // Report the roughest wording used in the period.
  for (const [re, label] of order) if (re.test(t)) return label;
  return null;
}
