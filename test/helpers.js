import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
export const fixture = (name) => fs.readFileSync(path.join(FIXTURES, name), "utf8");

// Instant the fixtures were captured; tests freeze Date here.
export const FIXTURE_NOW = Date.parse("2026-12-15T00:10:00Z");

/** Replace global fetch with a router that serves recorded upstream responses. */
export function installFetchMock() {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    if (url.startsWith("http://127.0.0.1")) return original(input, init);
    calls.push(url);
    const respond = (body, status = 200, headers = {}) =>
      new Response(init.method === "HEAD" ? null : body, { status, headers });
    const u = new URL(url);
    if (u.host === "api.tidesandcurrents.noaa.gov") {
      const p = u.searchParams;
      if (p.get("product") === "predictions") {
        return respond(fixture(p.get("interval") === "hilo" ? "coops-hilo.json" : "coops-hourly.json"));
      }
      if (p.get("product") === "wind" && p.get("station") === "8735180") return respond(fixture("coops-wind.json"));
      if (p.get("product") === "water_temperature" && p.get("station") === "8735180") return respond(fixture("coops-wtemp.json"));
      if (p.get("product") === "water_level" && p.get("station") === "8735180") return respond(fixture("coops-wlevel.json"));
      return respond(JSON.stringify({ error: { message: "No data was found." } }));
    }
    if (u.host === "www.ndbc.noaa.gov") {
      const file = u.pathname.split("/").pop();
      try {
        return respond(fixture(`ndbc-${file}`));
      } catch {
        return respond("<title>404 Not Found</title>", 404);
      }
    }
    if (u.host === "api.weather.gov") {
      if (u.pathname.includes("/observations/latest")) return respond(fixture("nws-obs.json"));
      if (u.pathname.startsWith("/zones/forecast/")) return respond(fixture("nws-marine.json"));
      if (u.pathname.startsWith("/alerts/active")) return respond(fixture("nws-alerts.json"));
    }
    if (u.host === "radar.weather.gov") {
      return respond("", 200, { "last-modified": "Tue, 15 Dec 2026 00:05:12 GMT" });
    }
    return respond("not mocked", 599);
  };
  return { calls, realFetch: original, restore: () => (globalThis.fetch = original) };
}
