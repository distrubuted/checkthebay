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
 * Pull a wave height (feet) out of NWS marine forecast text.
 * "Waves around 2 feet" → 2, "Waves 1 to 2 feet" → 2 (we report the upper bound),
 * "Waves 1 foot or less" → 1, "Seas 3 to 5 feet" → 5.
 */
export function parseWaveHeight(text) {
  if (!text) return null;
  const t = text.toLowerCase();
  let m = t.match(/(?:waves|seas)[^.]*?(\d+(?:\.\d+)?)\s+to\s+(\d+(?:\.\d+)?)\s+f(?:ee|oo)t/);
  if (m) return { minFt: Number(m[1]), maxFt: Number(m[2]) };
  m = t.match(/(?:waves|seas)[^.]*?(?:around|near|about)?\s*(\d+(?:\.\d+)?)\s+f(?:ee|oo)t\s+or\s+less/);
  if (m) return { minFt: 0, maxFt: Number(m[1]) };
  m = t.match(/(?:waves|seas)[^.]*?less than\s+(\d+(?:\.\d+)?)\s+f(?:ee|oo)t/);
  if (m) return { minFt: 0, maxFt: Number(m[1]) };
  m = t.match(/(?:waves|seas)[^.]*?(\d+(?:\.\d+)?)\s+f(?:ee|oo)t/);
  if (m) return { minFt: Number(m[1]), maxFt: Number(m[1]) };
  return null;
}

/** "Northwest winds 15 to 20 knots with gusts up to 25 knots" → { minKts, maxKts, gustKts } */
export function parseForecastWind(text) {
  if (!text) return null;
  const t = text.toLowerCase();
  const range = t.match(/winds?[^.]*?(\d+)\s+to\s+(\d+)\s+knots/);
  const single = t.match(/winds?[^.]*?(?:around|near)\s+(\d+)\s+knots/);
  const gust = t.match(/gusts?\s+(?:up\s+)?to\s+(?:around\s+)?(\d+)\s+knots/);
  if (!range && !single) return null;
  return {
    minKts: Number(range ? range[1] : single[1]),
    maxKts: Number(range ? range[2] : single[1]),
    gustKts: gust ? Number(gust[1]) : null,
  };
}
