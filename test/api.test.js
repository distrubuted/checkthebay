// End-to-end API tests against recorded upstream responses (no network).
import { test, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import { FIXTURE_NOW, installFetchMock } from "./helpers.js";
import { createApp } from "../src/app.js";
import { clearCache } from "../src/lib/cache.js";

let server;
let base;
let fetchMock;

before(async () => {
  mock.timers.enable({ apis: ["Date"], now: FIXTURE_NOW });
  fetchMock = installFetchMock();
  clearCache();
  server = createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  fetchMock.restore();
  mock.timers.reset();
});

// Our own requests to the local server must bypass the mock.
async function get(path) {
  const res = await fetchMock.realFetch(`${base}${path}`);
  return { status: res.status, body: await res.json() };
}

test("tides match the app's contract", async () => {
  const { status, body } = await get("/api/tides");
  assert.equal(status, 200);
  assert.equal(body.stationId, "8733821");
  assert.equal(body.station, "Point Clear, Mobile Bay");
  // Fields the app validates before rendering.
  for (const k of ["hourly", "extremes", "nextHigh", "nextLow"]) assert.ok(body[k], `missing ${k}`);
  assert.ok(body.hourly.length >= 30);
  assert.ok(body.hourly.every((h) => Number.isInteger(h.dt) && typeof h.height === "number"));
  assert.ok(body.extremes.every((e) => ["High", "Low"].includes(e.type) && Number.isInteger(e.timestamp)));
  const nowS = FIXTURE_NOW / 1000;
  assert.ok(body.nextHigh.timestamp > nowS && body.nextLow.timestamp > nowS);
  assert.equal(body.nextHigh.type, "High");
  assert.equal(typeof body.currentHeight, "number");
  assert.ok(["rising", "falling"].includes(body.trend));
});

test("nearest tide station by lat/lon", async () => {
  const { body } = await get("/api/tides?lat=30.26&lon=-88.08");
  assert.equal(body.stationId, "8735180");
});

test("conditions contain every section the app renders", async () => {
  const { status, body } = await get("/api/conditions");
  assert.equal(status, 200);
  assert.ok(body.tides.nextHigh);
  assert.equal(typeof body.weather.temperature, "number");
  assert.equal(typeof body.weather.humidity, "number");
  assert.ok(body.weather.conditions);
  assert.equal(body.wind.station, "Dauphin Island");
  assert.equal(typeof body.wind.speed, "number");
  assert.equal(typeof body.wind.directionDegrees, "number");
  assert.ok(body.wind.directionCardinal);
  assert.ok(body.marine.summary.length > 10);
  assert.equal(typeof body.marine.waveHeight, "number");
  assert.ok(body.moon.phase && typeof body.moon.illumination === "number");
  assert.equal(body.radar.status, "ok");
  assert.match(body.radar.imageUrl, /radar\.weather\.gov/);
  assert.ok(Array.isArray(body.alerts));
  assert.ok(["good", "caution", "bad", "unknown"].includes(body.rating));
  assert.equal(typeof body.water.temperatureF, "number");
});

test("beacons merge NDBC + CO-OPS and report sources", async () => {
  const { body } = await get("/api/beacons");
  const dauphin = body.stations.find((s) => s.code === "DAUPHIN");
  assert.equal(dauphin.online, true);
  assert.equal(dauphin.sources.windKts.source, "NOAA CO-OPS 8735180");
  // The Sofar fixture's last report is 2h20m before FIXTURE_NOW: stale, so null (never 0) and flagged.
  const sofar = body.stations.find((s) => s.code === "SOFAR");
  assert.equal(sofar.waveHeightFt, null);
  assert.equal(sofar.online, false);
  assert.equal(sofar.dataStatus, "stale");
  assert.ok(sofar.staleFields.waveHeightFt);
  assert.match(sofar.offlineReason, /No reading in the last 90 min/);
  const weeks = body.stations.find((s) => s.code === "WEEKSBAY");
  assert.equal(typeof weeks.salinityPsu, "number");
});

test("ARCOS-compatible endpoint mirrors the app's expected shape", async () => {
  const ok = await get("/api/arcos/realtime/DAUPHIN.json");
  assert.equal(ok.status, 200);
  const row = ok.body.data[0];
  for (const k of ["timestamp", "wind_speed_kts", "wind_gust_kts", "wind_direction", "water_temp_f", "salinity", "water_level_ft"]) {
    assert.ok(k in row, `missing ${k}`);
  }
  // Known but offline stations answer 200 with null readings (no console 404s in the app).
  const offline = await get("/api/arcos/realtime/GULFSTATEPARK.json");
  assert.equal(offline.status, 200);
  assert.equal(offline.body.online, false);
  assert.ok(offline.body.offlineReason);
  assert.equal(offline.body.data[0].wind_speed_kts, null);
  const unknown = await get("/api/arcos/realtime/NOPE.json");
  assert.equal(unknown.status, 404);
});

test("advisories are structured, zone-tagged and drive the rating", async () => {
  const { body } = await get("/api/conditions");
  assert.ok(Array.isArray(body.advisories));
  assert.equal(body.advisories.length, 1);
  const a = body.advisories[0];
  assert.equal(a.event, "Small Craft Advisory");
  assert.equal(a.zone, "GMZ631"); // default zone
  for (const k of ["headline", "onset", "ends"]) assert.ok(a[k], `missing ${k}`);
  assert.ok(["caution", "bad"].includes(body.rating));
  assert.ok(body.ratingFactors.some((f) => f.factor === "advisory"));
  const north = await get("/api/conditions?location=meaher");
  assert.equal(north.body.advisories[0].zone, "GMZ630");
  assert.equal(north.body.homeLocation.marineZone, "GMZ630");
});

test("outlook gives the next forecast period for the location's zone", async () => {
  const { body } = await get("/api/conditions");
  assert.equal(body.outlook.zone, "GMZ631");
  assert.equal(body.outlook.period, "Tuesday");
  assert.equal(body.outlook.wind.direction, "NW");
  assert.equal(body.outlook.wind.maxKts, 20);
  assert.equal(body.outlook.chop, "choppy");
  assert.match(body.outlook.summary, /^NW 15–20 kts Tuesday, 2 ft, choppy$/);
  assert.equal(body.outlook.level, "rough");
  // A rougher next period raises the rating, with a reason.
  assert.equal(body.rating, "bad");
  assert.match(body.ratingReason, /Building wind/);
});

test("weather is labelled as an inland airport observation, with thresholds", async () => {
  const { body } = await get("/api/conditions");
  assert.equal(body.weather.stationId, "KBFM");
  assert.equal(body.weather.stationName, "Mobile Downtown Airport");
  assert.match(body.weather.stationNote, /not on the water/);
  assert.equal(body.weather.showVisibility, false);
  assert.deepEqual(body.thresholds.visibility, { showBelowMi: 5, cautionBelowMi: 3, noGoBelowMi: 1 });
  assert.equal(body.thresholds.staleAfterMinutes, 90);
});

test("tides by home location: same-station observed vs predicted, local-day highs/lows", async () => {
  const pc = await get("/api/tides");
  assert.equal(pc.body.observed.available, false); // Point Clear has no gauge
  assert.equal(pc.body.observed.stationId, "8733821");
  const di = await get("/api/tides?location=dauphin");
  assert.equal(di.body.stationId, "8735180");
  assert.equal(di.body.location.id, "dauphin");
  const o = di.body.observed;
  assert.equal(o.available, true);
  assert.equal(o.stationId, "8735180");
  assert.equal(o.datum, "MLLW");
  assert.equal(o.heightFt, 1.91);
  assert.equal(typeof o.predictedFt, "number");
  assert.ok(Math.abs(o.differenceFt - (o.heightFt - o.predictedFt)) <= 0.011);
  assert.match(o.differenceText, /^Running (\d\.\d ft (above|below) predicted|on prediction)$/);
  assert.ok(di.body.sun.sunrise && di.body.sun.sunset);
  // "today" covers the whole Central-time day (FIXTURE_NOW is 6:10 PM CST on Dec 14).
  const dayStart = Date.parse("2026-12-14T06:00:00Z") / 1000;
  assert.ok(di.body.today.length >= 1);
  assert.ok(di.body.today.every((e) => e.timestamp >= dayStart && e.timestamp < dayStart + 86400));
});

test("sofar buoy shape", async () => {
  const { body } = await get("/api/buoys/sofar");
  assert.equal(body.id, "sofar");
  assert.equal(body.significantWaveHeightFt, null);
  assert.equal(body.dataStatus, "stale");
});

test("geojson + static routes", async () => {
  const geo = await get("/api/stations.geojson");
  assert.equal(geo.body.type, "FeatureCollection");
  assert.equal(geo.body.features[0].geometry.type, "Point");
  const reefs = await get("/api/reefs/inshore");
  assert.ok(reefs.body.reefs.length > 0);
  const legacy = await get("/api/refs/inshore");
  assert.deepEqual(legacy.body, reefs.body);
  const health = await get("/api/health");
  assert.equal(health.body.ok, true);
});

test("upstream failure serves stale cache instead of erroring", async () => {
  await get("/api/tides"); // warm
  const realMocked = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).startsWith(base)) return fetchMock.realFetch(url);
    throw new Error("network down");
  };
  try {
    mock.timers.setTime(FIXTURE_NOW + 4 * 3600 * 1000); // past the tide cache TTL
    const { status, body } = await get("/api/tides");
    assert.equal(status, 200);
    assert.ok(body.nextHigh);
  } finally {
    globalThis.fetch = realMocked;
    mock.timers.setTime(FIXTURE_NOW);
  }
});
