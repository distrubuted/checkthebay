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
import { resolveLocation } from "../config/locations.js";
import { THRESHOLDS, bayStatus, levelRank, visibilityStatus } from "../config/thresholds.js";
import { cached } from "../lib/cache.js";
import { fetchHead } from "../lib/http.js";
import { BAY_TZ } from "../lib/time.js";
import { toCardinal } from "../lib/units.js";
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

// Short names for the airport stations; these are land observations, not on the water.
const OBS_STATION_NAMES = {
  KBFM: "Mobile Downtown Airport",
  KMOB: "Mobile Regional Airport",
  KJKA: "Gulf Shores Airport",
};

function formatWeather(o) {
  const name = OBS_STATION_NAMES[o.station] || o.stationName || null;
  const vis = o.visibilityMi ?? null;
  const fog = /fog|mist|haze|smoke/i.test(o.conditions || "");
  return {
    temperature: o.temperatureF,
    feelsLike: o.feelsLikeF,
    humidity: o.humidity,
    visibility: o.visibilityMi,
    conditions: o.conditions,
    dewpoint: o.dewpointF ?? null,
    pressureInHg: o.pressureInHg ?? null,
    station: o.fromForecast ? o.station : name ? `${o.station} (${name})` : o.station,
    stationId: o.fromForecast ? null : o.station,
    stationName: name,
    stationNote: o.fromForecast ? "Forecast, not an observation" : "Airport observation on land, not on the water",
    source: o.fromForecast ? "NWS hourly forecast" : "NWS observation",
    updatedAt: o.observedAt,
    fog,
    visibilityStatus: visibilityStatus(vis),
    // Show visibility on the home card only when it is reduced.
    showVisibility: vis != null && vis < THRESHOLDS.visibility.showBelowMi,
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
    temperatureSource: t?.sources.waterTempF?.source ?? null,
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
          chop: nws.parseChop(p.text),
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
      // The headline wave height is a forecast (NWS), not a buoy measurement.
      waveHeightSource: "forecast",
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

// ---- advisories (NWS marine alerts for the Mobile Bay zones) ----

const BAY_ZONES = [MARINE_ZONES.north.zone, MARINE_ZONES.south.zone];
const ZONE_NAMES = Object.fromEntries(Object.values(MARINE_ZONES).map((z) => [z.zone, z.name]));
// Warnings mean no-go; advisories and statements mean caution.
const NO_GO_EVENTS = /gale warning|storm warning|hurricane|tropical storm warning|special marine warning|hazardous seas warning|tsunami warning/i;

export function buildAdvisories(alerts, preferredZone) {
  return (alerts || [])
    .map((a) => {
      const zones = (a.zones || []).filter((z) => BAY_ZONES.includes(z));
      if (!zones.length) return null;
      const zone = zones.includes(preferredZone) ? preferredZone : zones[0];
      return {
        id: a.id,
        event: a.event,
        headline: a.headline,
        onset: a.onset ?? null,
        ends: a.ends ?? a.expires ?? null,
        zone,
        zoneName: ZONE_NAMES[zone],
        zones,
        severity: a.severity ?? null,
        level: NO_GO_EVENTS.test(a.event || "") ? "rough" : "caution",
        description: a.description ?? null,
        instruction: a.instruction ?? null,
      };
    })
    .filter(Boolean)
    .sort((x, y) => levelRank(y.level) - levelRank(x.level));
}

// ---- "Next:" forecast line ----

const range = (lo, hi, unit) => (lo == null ? null : lo === hi || hi == null ? `${lo} ${unit}` : `${lo}–${hi} ${unit}`);

export function buildOutlook(marine, zoneId) {
  const zones = marine?.zones || [];
  const zone = zones.find((z) => z.zone === zoneId) || zones.find((z) => z.zone === MARINE_ZONES.south.zone) || zones[0];
  const p = zone?.periods?.[1];
  if (!p) return null;
  const w = p.wind;
  const windText = w ? [w.direction, range(w.minKts, w.maxKts, "kts")].filter(Boolean).join(" ") : null;
  const wavesText = !p.waves ? null : p.waves.minFt === 0 ? `up to ${p.waves.maxFt} ft` : range(p.waves.minFt, p.waves.maxFt, "ft");
  const level = bayStatus(w?.maxKts ?? null, p.waves?.maxFt ?? null, w?.gustKts ?? null);
  const parts = [windText, p.name].filter(Boolean).join(" ");
  return {
    zone: zone.zone,
    zoneName: zone.name,
    period: p.name,
    text: p.text,
    wind: w,
    waves: p.waves,
    chop: p.chop,
    level,
    // e.g. "NW 15–20 kts Tuesday Night, 2 ft, choppy"
    summary: [parts || null, wavesText, p.chop].filter(Boolean).join(", "),
  };
}

// ---- overall rating ----

const RATING = { good: "good", caution: "caution", rough: "bad", unknown: "unknown" };
const STATUS_FROM_RATING = { good: "good", caution: "caution", bad: "rough", unknown: "unknown" };

/**
 * Overall go / caution / no-go. Each factor can only raise the level:
 * observed wind + forecast waves, visibility, active advisories, and the next forecast period.
 */
export function overallRating({ wind, marine, weather, advisories = [], outlook = null }) {
  const gust = wind?.gust ?? null;
  const sustained = wind?.speed ?? null;
  const factors = [];
  const now = bayStatus(sustained, marine?.waveHeight ?? null, gust);
  let level = now;
  const parts = [];
  if (sustained != null) parts.push(`Wind ${Math.round(sustained)} kt${gust ? ` gusting ${Math.round(gust)}` : ""}`);
  if (marine?.waveHeight != null) parts.push(`waves up to ${marine.waveHeight} ft (forecast)`);
  if (parts.length) factors.push({ factor: "conditions", level: now, text: parts.join(", ") });

  const vis = weather?.visibility ?? null;
  const visLevel = visibilityStatus(vis);
  if (visLevel && visLevel !== "good") {
    const what = weather?.fog ? "Fog" : "Low visibility";
    factors.push({ factor: "visibility", level: visLevel, text: `${what}, visibility ${vis} mi` });
  } else if (weather?.fog && vis != null && vis < THRESHOLDS.visibility.showBelowMi) {
    factors.push({ factor: "visibility", level: "good", text: `Patchy fog, visibility ${vis} mi` });
  }

  for (const a of advisories) factors.push({ factor: "advisory", level: a.level, text: a.event });

  if (outlook && levelRank(outlook.level) > levelRank(now === "unknown" ? "good" : now)) {
    const windBuild = outlook.wind && bayStatus(outlook.wind.maxKts, null, outlook.wind.gustKts) === outlook.level;
    factors.push({
      factor: "outlook",
      level: outlook.level,
      text: `${windBuild ? "Building wind" : "Building seas"}: ${outlook.summary}`,
    });
  }

  for (const f of factors) {
    if (level === "unknown" && f.factor !== "conditions") level = "good";
    if (levelRank(f.level) > levelRank(level)) level = f.level;
  }
  const rating = RATING[level] || "unknown";
  return {
    rating,
    status: STATUS_FROM_RATING[rating],
    ratingReason: factors.map((f) => f.text).join("; ") || null,
    ratingFactors: factors,
  };
}

export async function getConditions(query = {}) {
  const loc = resolveLocation(query.location);
  const [tides, obs, beacons, marine, alerts, radar] = await Promise.all([
    safe("tides", () => getTides({ station: loc.tideStation, location: query.location })),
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
  const advisories = buildAdvisories(alertList, loc.marineZone);
  const outlook = marine.zones ? buildOutlook(marine, loc.marineZone) : null;
  return {
    updatedAt: new Date().toISOString(),
    location: "Mobile Bay, AL",
    homeLocation: { id: loc.id, name: loc.name, tideStation: loc.tideStation, marineZone: loc.marineZone },
    timeZone: BAY_TZ,
    ...overallRating({ wind, marine, weather, advisories, outlook }),
    advisories,
    outlook,
    tides,
    weather,
    wind,
    water,
    marine,
    alerts: alertList,
    moon: getMoon(BAY_CENTER.lat, BAY_CENTER.lon),
    sun: getSun(BAY_CENTER.lat, BAY_CENTER.lon),
    radar,
    thresholds: THRESHOLDS,
  };
}
