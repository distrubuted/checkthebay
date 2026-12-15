import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers.js";
import { parseRealtime, latestValues } from "../src/sources/ndbc.js";
import { parseWaveHeight, parseForecastWind } from "../src/sources/nws.js";
import { moonPhaseName } from "../src/sources/astro.js";
import { localDayStart, parseCoopsTime, coopsDate } from "../src/lib/time.js";
import { bayStatus, toCardinal } from "../src/lib/units.js";
import { mergeReadings } from "../src/services/beacons.js";

test("NDBC realtime text parses with MM as null, newest first", () => {
  const rows = parseRealtime(fixture("ndbc-DPHA1.txt"));
  assert.ok(rows.length > 10);
  assert.ok(rows[0].time >= rows[1].time);
  assert.equal(rows[0].WDIR, null);
  assert.equal(typeof rows[0].PRES, "number");
});

test("NDBC latestValues skips missing values and enforces max age", () => {
  const rows = parseRealtime(`#YY  MM DD hh mm WDIR WSPD
#yr  mo dy hr mn degT m/s
2026 12 14 23 00  MM  1.5
2026 12 14 22 00 250  2.0
2026 12 13 22 00 180  9.0`);
  const now = Date.UTC(2026, 11, 14, 23, 30);
  const v = latestValues(rows, ["WDIR", "WSPD"], { now, maxAgeMs: 3 * 3600e3 });
  assert.deepEqual(v.WSPD, { value: 1.5, time: Date.UTC(2026, 11, 14, 23, 0) });
  assert.deepEqual(v.WDIR, { value: 250, time: Date.UTC(2026, 11, 14, 22, 0) });
  const strict = latestValues(rows, ["WDIR"], { now, maxAgeMs: 60 * 1000 });
  assert.equal(strict.WDIR, undefined);
});

test("NDBC string columns (spectral steepness) survive parsing", () => {
  const rows = parseRealtime(fixture("ndbc-42357.spec"));
  assert.ok(rows.some((r) => typeof r.STEEPNESS === "string"));
});

test("marine forecast wave heights", () => {
  assert.deepEqual(parseWaveHeight("West winds 10 to 15 knots. Waves around 2 feet. Choppy."), { minFt: 2, maxFt: 2 });
  assert.deepEqual(parseWaveHeight("Waves 1 foot or less, then around 2 feet after midnight."), { minFt: 0, maxFt: 1 });
  assert.deepEqual(parseWaveHeight("Waves 1 to 2 feet. A light chop."), { minFt: 1, maxFt: 2 });
  assert.deepEqual(parseWaveHeight("Seas 3 to 5 feet."), { minFt: 3, maxFt: 5 });
  assert.deepEqual(parseWaveHeight("Waves less than 1 foot. Smooth."), { minFt: 0, maxFt: 1 });
  assert.equal(parseWaveHeight("Northwest winds 10 knots."), null);
});

test("marine forecast winds", () => {
  assert.deepEqual(
    parseForecastWind("Northwest winds 10 to 15 knots with gusts up to 20 knots."),
    { minKts: 10, maxKts: 15, gustKts: 20 }
  );
  assert.deepEqual(parseForecastWind("East winds around 5 knots."), { minKts: 5, maxKts: 5, gustKts: null });
});

test("moon phase names", () => {
  assert.equal(moonPhaseName(0), "New Moon");
  assert.equal(moonPhaseName(0.25), "First Quarter");
  assert.equal(moonPhaseName(0.4), "Waxing Gibbous");
  assert.equal(moonPhaseName(0.5), "Full Moon");
  assert.equal(moonPhaseName(0.9), "Waning Crescent");
});

test("Central-time day boundaries across DST", () => {
  // CST (UTC-6) in December, CDT (UTC-5) in July.
  assert.equal(localDayStart(new Date("2026-12-15T03:00:00Z")).toISOString(), "2026-12-14T06:00:00.000Z");
  assert.equal(localDayStart(new Date("2026-07-04T12:00:00Z")).toISOString(), "2026-07-04T05:00:00.000Z");
});

test("CO-OPS time helpers round-trip", () => {
  const t = parseCoopsTime("2026-12-15 07:49");
  assert.equal(new Date(t * 1000).toISOString(), "2026-12-15T07:49:00.000Z");
  assert.equal(coopsDate(new Date(t * 1000)), "20261215 07:49");
});

test("status thresholds match the app", () => {
  assert.equal(bayStatus(12, 1.5), "good");
  assert.equal(bayStatus(13, 1), "caution");
  assert.equal(bayStatus(5, 3), "caution");
  assert.equal(bayStatus(19, 0), "rough");
  assert.equal(bayStatus(null, null), "unknown");
  assert.equal(toCardinal(359), "N");
  assert.equal(toCardinal(225), "SW");
});

test("beacon merge keeps wind fields from one instrument and falls through per field", () => {
  const t = Date.UTC(2026, 11, 14, 23);
  const { readings, sources } = mergeReadings([
    { label: "A", values: { airTempF: { value: 60, time: t } } },
    { label: "B", values: { windKts: { value: 8.04, time: t }, windDirDeg: { value: 270, time: t }, waterTempF: { value: 62.25, time: t } } },
    { label: "C", values: { windKts: { value: 20, time: t }, gustKts: { value: 25, time: t }, airTempF: { value: 99, time: t } } },
  ]);
  assert.equal(readings.windKts, 8);
  assert.equal(readings.gustKts, undefined, "gust must not be borrowed from another instrument");
  assert.equal(readings.windDirDeg, 270);
  assert.equal(readings.airTempF, 60);
  assert.equal(readings.waterTempF, 62.3);
  assert.equal(sources.windKts.source, "B");
});
