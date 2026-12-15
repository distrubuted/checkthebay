#!/usr/bin/env node
// Post-deploy check against a live API: verifies real, fresh data is flowing.
// Usage: node scripts/smoke.js [baseUrl]   (default https://checkthebay.onrender.com)
const base = (process.argv[2] || "https://checkthebay.onrender.com").replace(/\/$/, "");
let failures = 0;

function check(label, cond, detail = "") {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
  if (!cond) failures += 1;
}

async function get(path) {
  const res = await fetch(base + path, { signal: AbortSignal.timeout(90_000) }); // free tier cold start
  return { status: res.status, body: await res.json() };
}

const minutesOld = (iso) => (Date.now() - Date.parse(iso)) / 60000;
const now = Date.now() / 1000;

const tides = await get("/api/tides");
check("tides 200", tides.status === 200);
check("tides nextHigh in the future", tides.body.nextHigh?.timestamp > now, tides.body.nextHigh?.time);
check("tides nextLow in the future", tides.body.nextLow?.timestamp > now, tides.body.nextLow?.time);
check("tides hourly covers now", tides.body.hourly?.some((h) => Math.abs(h.dt - now) < 3600));

const c = await get("/api/conditions");
check("conditions 200", c.status === 200);
check("weather temperature", typeof c.body.weather?.temperature === "number", `${c.body.weather?.temperature}°F ${c.body.weather?.station}`);
check("weather fresh (<3h)", c.body.weather?.updatedAt && minutesOld(c.body.weather.updatedAt) < 180);
check("wind speed", typeof c.body.wind?.speed === "number", `${c.body.wind?.speed} kt ${c.body.wind?.directionCardinal} @ ${c.body.wind?.station}`);
check("marine summary", Boolean(c.body.marine?.summary), c.body.marine?.summary?.slice(0, 60));
check("radar ok", c.body.radar?.status === "ok");
check("moon phase", Boolean(c.body.moon?.phase), c.body.moon?.phase);
check("advisories array", Array.isArray(c.body.advisories), (c.body.advisories || []).map((a) => `${a.event} (${a.zone})`).join(", ") || "none active");
check("outlook (Next:)", Boolean(c.body.outlook?.summary), c.body.outlook?.summary);
check("thresholds published", c.body.thresholds?.visibility?.cautionBelowMi === 3);

const di = await get("/api/tides?location=dauphin");
check("Dauphin Island tides with same-station observed", di.body.stationId === "8735180" && di.body.observed?.stationId === "8735180",
  di.body.observed?.available ? di.body.observed.differenceText : di.body.observed?.reason);

const b = await get("/api/beacons");
const online = (b.body.stations || []).filter((s) => s.online);
const zeroes = (b.body.stations || []).filter((s) => s.windKts === 0 && s.gustKts == null && s.windDirDeg == null);
check("no placeholder 0-kt wind readings", zeroes.length === 0, zeroes.map((s) => s.code).join(", "));
check("beacons online >= 5", online.length >= 5, online.map((s) => s.code).join(", "));

console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
