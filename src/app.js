import express from "express";
import cors from "cors";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { TIDE_STATIONS } from "./config/stations.js";
import { DEFAULT_LOCATION, HOME_LOCATIONS } from "./config/locations.js";
import { THRESHOLDS } from "./config/thresholds.js";
import { cacheStats } from "./lib/cache.js";
import { dislEnabled } from "./sources/disl.js";
import { getBeacon, getBeacons, toArcosRealtimeShape, toWaveBuoyShape } from "./services/beacons.js";
import { getConditions } from "./services/conditions.js";
import { getTides } from "./services/tides.js";

const DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data");
const readData = (file) => JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), "utf8"));

// Wrap async handlers: JSON errors, short public caching for successful responses.
const handle = (fn, { maxAge = 60 } = {}) => async (req, res) => {
  try {
    const body = await fn(req, res);
    if (res.headersSent) return;
    if (body === undefined || body === null) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    res.set("Cache-Control", `public, max-age=${maxAge}`);
    res.json(body);
  } catch (err) {
    console.error(`${req.method} ${req.originalUrl} failed:`, err);
    res.status(502).json({ ok: false, error: "upstream_unavailable", detail: err.message });
  }
};

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(cors());

  const api = express.Router();

  api.get("/health", (_req, res) => {
    res.json({ ok: true, uptimeS: Math.round(process.uptime()), dislDirect: dislEnabled(), cache: cacheStats() });
  });

  // Tides (NOAA CO-OPS). ?station=8733821 or ?lat=&lon= (nearest station). Default: Point Clear.
  const tides = handle((req) => getTides(req.query), { maxAge: 300 });
  api.get("/tides", tides);
  api.get("/conditions/tides", tides);
  api.get("/tides/stations", (_req, res) => res.json({ ok: true, stations: TIDE_STATIONS }));
  api.get("/locations", (_req, res) =>
    res.json({ ok: true, default: DEFAULT_LOCATION, locations: HOME_LOCATIONS, thresholds: THRESHOLDS }));

  // Everything for the conditions screen in one call.
  // ?location=<home location id> picks the tide station and bay zone (see /api/locations).
  const conditions = handle((req) => getConditions(req.query));
  api.get("/conditions", conditions);
  api.get("/full-conditions", conditions);

  // Live observing stations ("beacons").
  api.get("/beacons", handle(() => getBeacons()));
  api.get("/beacons/:id", handle((req) => getBeacon(req.params.id)));
  api.get("/stations", handle(async () => ({ ok: true, ...(await getBeacons()) })));
  api.get("/stations.geojson", handle(async () => {
    const { stations, updatedAt } = await getBeacons();
    return {
      type: "FeatureCollection",
      updatedAt,
      features: stations.map(({ lat, lon, sources, errors, ...props }) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [lon, lat] },
        properties: { ...props, active: props.online },
      })),
    };
  }));

  // Drop-in replacements for the app's ARCOS calls (`${API}/arcos/realtime/${CODE}.json`).
  api.get("/arcos/realtime/:file", handle(async (req) => {
    const code = req.params.file.replace(/\.json$/i, "");
    const b = await getBeacon(code);
    // Known stations always answer 200 (offline ones with null readings and a reason), so the app never logs 404s.
    return b ? toArcosRealtimeShape(b) : null;
  }));
  api.get("/buoys/:id", handle(async (req) => {
    const b = await getBeacon(req.params.id);
    return b ? toWaveBuoyShape(b) : null;
  }));

  // Static reference data.
  const reefs = (_req, res) => res.json({ ok: true, reefs: readData("reefs-inshore.json") });
  api.get("/reefs/inshore", reefs);
  api.get("/refs/inshore", reefs); // legacy typo kept for old clients

  app.use("/api", api);

  app.get("/", (_req, res) => {
    res.json({
      ok: true,
      name: "CheckTheBay API",
      sources: [
        "NOAA CO-OPS (tides, water level, water temp, wind)",
        "NOAA NDBC (DISL ARCOS stations, buoys, Weeks Bay NERR)",
        "NWS api.weather.gov (observations, Mobile Bay marine forecast, alerts, radar)",
        dislEnabled() ? "DISL ARCOS API (direct)" : "DISL ARCOS API (disabled: set DISL_API_KEY)",
      ],
      routes: [
        "/api/health", "/api/conditions?location=", "/api/tides?station=|location=", "/api/locations", "/api/tides/stations", "/api/beacons",
        "/api/beacons/:id", "/api/stations", "/api/stations.geojson", "/api/arcos/realtime/:CODE.json",
        "/api/buoys/sofar", "/api/reefs/inshore",
      ],
    });
  });

  app.use((_req, res) => res.status(404).json({ ok: false, error: "not_found" }));
  return app;
}
