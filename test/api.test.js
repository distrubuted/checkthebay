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
  const sofar = body.stations.find((s) => s.code === "SOFAR");
  assert.equal(typeof sofar.waveHeightFt, "number");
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
  const missing = await get("/api/arcos/realtime/GULFSTATEPARK.json");
  assert.equal(missing.status, 404);
});

test("sofar buoy shape", async () => {
  const { body } = await get("/api/buoys/sofar");
  assert.equal(body.id, "sofar");
  assert.equal(typeof body.significantWaveHeightFt, "number");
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
