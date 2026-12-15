// Aggregated bay conditions. Shape is a superset of what the CheckTheBay app reads:
//   tides   { currentHeight, nextHigh, nextLow, extremes, hourly }
//   weather { temperature, feelsLike, humidity, visibility, conditions }
//   wind    { speed, gust, directionDegrees, directionCardinal }   (knots)
//   marine  { summary, waveHeight }                                 (feet)
//   moon    { phase, illumination, moonrise, moonset }
//   radar   { status: "ok", imageUrl, updatedAt }
import {
  BAY_CENTER, BAY_WATER_TEMP_PRIORITY, BAY_WIND_PRIORITY, MARINE_ZONES, NWS_OBS_STATIONS, RADAR,
} from "../config/stations.js";
import { cached } from "../lib/cache.js";
import { fetchHead } from "../lib/http.js";
import { toCardinal, bayStatus } from "../lib/units.js";
import { getMoon, getSun } from "../sources/astro.js";
import * as nws from "../sources/nws.js";
import { getBeacons } from "./beacons.js";
import { getTides } from "./tides.js";

const MIN = 60 * 1000;

async function safe(name, fn) {
  try {
    return await fn();
  } catch (err) {
    console.error(`[conditions] ${name} failed: ${err.message}`);
    return { status: "unavailable", error: err.message };
  }
}

function getWeatherObs() {
  return cached("nws:obs", 10 * MIN, async () => {
    let lastErr;
    for (const id of NWS_OBS_STATIONS) {
      try {
        const o = await nws.getLatestObservation(id);
        const ageMin = o.observedAt ? (Date.now() - Date.parse(o.observedAt)) / MIN : Infinity;
        if (o.temperatureF == null || ageMin > 180) continue; // try the next airport
        return o;
      } catch (err) {
        lastErr = err;
      }
    }
    // Fall back to the current hour of the NWS forecast.
    const [h] = await nws.getHourlyForecast(BAY_CENTER.lat, BAY_CENTER.lon);
    if (!h) throw lastErr || new Error("No NWS observation or forecast available");
    return {
      station: "NWS forecast",
      observedAt: h.startTime,
      conditions: h.shortForecast,
      temperatureF: h.temperatureF,
      feelsLikeF: h.temperatureF,
      humidity: h.humidity,
      visibilityMi: null,
      fromForecast: true,
    };
  });
}

function formatWeather(o) {
  return {
    temperature: o.temperatureF,
    feelsLike: o.feelsLikeF,
    humidity: o.humidity,
    visibility: o.visibilityMi,
    conditions: o.conditions,
    dewpoint: o.dewpointF ?? null,
    pressureInHg: o.pressureInHg ?? null,
    station: o.stationName ? `${o.station} ${o.stationName}` : o.station,
    source: o.fromForecast ? "NWS hourly forecast" : "NWS observation",
    updatedAt: o.observedAt,
  };
}

function pickBeacon(stations, priority, predicate) {
  for (const id of priority) {
    const s = stations.find((x) => x.id === id);
    if (s && predicate(s)) return s;
  }
  return null;
}

function buildWind(beacons, weatherObs) {
  const s = pickBeacon(beacons.stations, BAY_WIND_PRIORITY, (b) => b.windKts != null);
  if (s) {
    return {
      speed: s.windKts,
      gust: s.gustKts ?? null,
      directionDegrees: s.windDirDeg ?? null,
      directionCardinal: s.windDirText ?? null,
      units: "kts",
      station: s.name,
      source: s.sources.windKts?.source,
      updatedAt: s.sources.windKts?.observedAt,
      readings: beacons.stations
        .filter((b) => b.windKts != null)
        .map((b) => ({
          id: b.id, name: b.name, speed: b.windKts, gust: b.gustKts ?? null,
          directionDegrees: b.windDirDeg ?? null, directionCardinal: b.windDirText ?? null,
          updatedAt: b.sources.windKts?.observedAt,
        })),
    };
  }
  if (weatherObs?.windKts != null) {
    return {
      speed: weatherObs.windKts, gust: weatherObs.gustKts, directionDegrees: weatherObs.windDirDeg,
      directionCardinal: toCardinal(weatherObs.windDirDeg), units: "kts",
      station: weatherObs.station, source: "NWS observation", updatedAt: weatherObs.observedAt, readings: [],
    };
  }
  return { status: "unavailable", speed: null, gust: null, directionDegrees: null, directionCardinal: null };
}

function buildWater(beacons) {
  const t = pickBeacon(beacons.stations, BAY_WATER_TEMP_PRIORITY, (b) => b.waterTempF != null);
  const sal = beacons.stations.find((b) => b.salinityPsu != null);
  return {
    temperatureF: t?.waterTempF ?? null,
    temperatureStation: t?.name ?? null,
    temperatureUpdatedAt: t?.sources.waterTempF?.observedAt ?? null,
    salinityPsu: sal?.salinityPsu ?? null,
    salinityStation: sal?.name ?? null,
  };
}

async function getMarine() {
  return cached("nws:marine", 15 * MIN, async () => {
    const [south, north] = await Promise.all([
      nws.getMarineZoneForecast(MARINE_ZONES.south.zone),
      nws.getMarineZoneForecast(MARINE_ZONES.north.zone).catch(() => null),
    ]);
    const zone = (z, meta) =>
      z && {
        zone: meta.zone,
        name: meta.name,
        issuedAt: z.issuedAt,
        periods: z.periods.slice(0, 6).map((p) => ({
          ...p,
          waves: nws.parseWaveHeight(p.text),
          wind: nws.parseForecastWind(p.text),
        })),
      };
    return { south: zone(south, MARINE_ZONES.south), north: zone(north, MARINE_ZONES.north) };
  }).then(({ south, north }) => {
    const now = south.periods[0];
    // Use the rougher of the two bay zones for the headline wave height.
    const heights = [south, north].filter(Boolean).map((z) => z.periods[0]?.waves?.maxFt).filter((v) => v != null);
    const waveHeight = heights.length ? Math.max(...heights) : null;
    return {
      summary: now?.text ?? null,
      period: now?.name ?? null,
      waveHeight,
      waveHeightText: waveHeight == null ? null : `${waveHeight} ft`,
      zones: [south, north].filter(Boolean),
      source: "NWS Mobile coastal waters forecast",
      updatedAt: south.issuedAt,
    };
  });
}

async function getAlerts() {
  return cached("nws:alerts", 5 * MIN, () =>
    nws.getActiveAlerts({ zones: [MARINE_ZONES.north.zone, MARINE_ZONES.south.zone], point: BAY_CENTER })
  );
}

async function getRadar() {
  return cached("radar", 5 * MIN, async () => {
    let updatedAt = new Date().toISOString();
    try {
      const res = await fetchHead(RADAR.loopUrl);
      const lm = res.headers.get("last-modified");
      if (lm) updatedAt = new Date(lm).toISOString();
    } catch (err) {
      return { status: "unavailable", imageUrl: RADAR.loopUrl, error: err.message, updatedAt: null };
    }
    return {
      status: "ok",
      site: RADAR.site,
      imageUrl: RADAR.loopUrl,
      stillImageUrl: RADAR.stillUrl,
      source: "NWS NEXRAD (radar.weather.gov)",
      updatedAt,
    };
  });
}

// Overall go/no-go using the same thresholds as the app's station status.
function overallRating({ wind, marine, alerts }) {
  const gust = wind?.gust ?? null;
  const sustained = wind?.speed ?? null;
  const effectiveWind = Math.max(sustained ?? 0, gust != null ? gust - 5 : 0);
  const status = bayStatus(sustained == null ? null : effectiveWind, marine?.waveHeight ?? null);
  const marineAlerts = (alerts || []).filter((a) => /small craft|gale|storm|hurricane|marine|rip current/i.test(a.event));
  let rating = status === "rough" ? "bad" : status === "caution" ? "caution" : status === "good" ? "good" : "unknown";
  const reasons = [];
  if (sustained != null) reasons.push(`Wind ${Math.round(sustained)} kt${gust ? ` gusting ${Math.round(gust)}` : ""}`);
  if (marine?.waveHeight != null) reasons.push(`waves up to ${marine.waveHeight} ft`);
  if (marineAlerts.length) {
    reasons.push(marineAlerts.map((a) => a.event).join(", "));
    if (rating === "good") rating = "caution";
  }
  return { rating, status, ratingReason: reasons.join("; ") || null };
}

export async function getConditions() {
  const [tides, obs, beacons, marine, alerts, radar] = await Promise.all([
    safe("tides", () => getTides()),
    safe("weather", getWeatherObs),
    safe("beacons", getBeacons),
    safe("marine", getMarine),
    safe("alerts", getAlerts),
    safe("radar", getRadar),
  ]);
  const weather = obs.error ? obs : formatWeather(obs);
  const wind = buildWind(beacons.stations ? beacons : { stations: [] }, obs.error ? null : obs);
  const water = beacons.stations ? buildWater(beacons) : { temperatureF: null };
  const alertList = Array.isArray(alerts) ? alerts : [];
  return {
    updatedAt: new Date().toISOString(),
    location: "Mobile Bay, AL",
    ...overallRating({ wind, marine, alerts: alertList }),
    tides,
    weather,
    wind,
    water,
    marine,
    alerts: alertList,
    moon: getMoon(BAY_CENTER.lat, BAY_CENTER.lon),
    sun: getSun(BAY_CENTER.lat, BAY_CENTER.lon),
    radar,
  };
}
