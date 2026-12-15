# CheckTheBay API

Backend for [didyoucheckthebay.com](https://didyoucheckthebay.com): live Mobile Bay tides, weather,
wind, water, marine forecast, alerts, radar and observing-station ("beacon") data.

**Every data source is free and needs no paid key.** (The paid WorldTides API was replaced by NOAA.)

| Data | Source |
| --- | --- |
| Tide predictions (highs/lows + hourly curve) | NOAA CO-OPS harmonic predictions — default station Point Clear (8733821) |
| Observed water level, water temp, wind | NOAA CO-OPS sensors (Dauphin Island, Coast Guard Sector Mobile, State Docks, Fort Morgan) |
| ARCOS stations (Dauphin Island Sea Lab) | NOAA NDBC realtime feeds (DPHA1, KATA1, MBLA1, …); direct DISL API when `DISL_API_KEY` is set |
| Waves | NDBC: DISL Sofar Spotter (42357), Orange Beach buoy (42012) |
| Salinity / water quality | NDBC: Weeks Bay NERR (WKQA1); DISL hydro stations with `DISL_API_KEY` |
| Weather now | NWS observations (KBFM → KMOB → KJKA fallback, then NWS hourly forecast) |
| Marine forecast | NWS zones GMZ631 Southern / GMZ630 Northern Mobile Bay |
| Alerts | NWS active alerts for both bay zones + Point Clear |
| Radar | NWS NEXRAD KMOB loop |
| Sun & moon | Computed locally (suncalc) |

Every upstream response is cached in memory with request de-duplication. If a source goes down, the
last good value keeps being served (tides up to 48 h, everything else up to 6 h), so one outage
never blanks the app. A background loop refreshes the caches every 5 minutes.

## Endpoints (base `/api`)

| Route | Notes |
| --- | --- |
| `GET /conditions` (alias `/full-conditions`) | Everything for the conditions screen: `tides, weather, wind, water, marine, alerts, moon, sun, radar, rating` |
| `GET /tides` (alias `/conditions/tides`) | `?station=8733821` or `?lat=&lon=` (nearest NOAA station). Shape: `{ currentHeight, trend, nextHigh, nextLow, extremes[], hourly[], observed }` |
| `GET /tides/stations` | NOAA tide stations around the bay |
| `GET /beacons`, `GET /beacons/:id` | Merged live readings per station, with per-field source + observation time |
| `GET /stations`, `GET /stations.geojson` | Same stations as JSON / GeoJSON (for map layers) |
| `GET /arcos/realtime/:CODE.json` | Drop-in replacement for the app's `api.disl.edu/arcos/realtime/...` calls |
| `GET /buoys/sofar` | Shape used by the app's Sofar buoy card |
| `GET /reefs/inshore` (legacy `/refs/inshore`) | Static inshore reef list |
| `GET /health` | Uptime + cache status |

Units: wind in knots, temperatures °F, heights in feet (tides relative to MLLW), timestamps in
epoch seconds for tide points and ISO 8601 elsewhere.

## Run locally

```bash
npm install
npm start          # http://localhost:8787/api/conditions
npm test           # offline tests against recorded NOAA/NWS responses
npm run smoke -- http://localhost:8787   # live checks that real, fresh data is flowing
```

## Deploy (Render free tier)

The app already calls `https://checkthebay.onrender.com`. `render.yaml` describes the service
(free plan, Node 22, health check `/api/health`). Pushing to `main` redeploys when auto-deploy is on.
After a deploy, run `npm run smoke` to verify production.

Free-tier note: Render sleeps the service after 15 minutes without traffic. The
`Keep-alive & production check` GitHub Actions workflow pings `/api/health` every 10 minutes to keep it
awake (one always-on service fits in Render's 750 free hours/month) and runs the smoke check daily;
a failed run emails the repo owner. GitHub pauses scheduled workflows after 60 days without repo
activity — re-enable it from the Actions tab if that happens.

### Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `PORT` | no | Set by Render |
| `DISL_API_KEY` | no | Dauphin Island Sea Lab ARCOS API key (free, request from DISL). Adds water temp, salinity, dissolved oxygen and turbidity at all ARCOS stations, plus Middle Bay Lighthouse and Battleship Park met data. |
| `HTTP_USER_AGENT` | no | Override the User-Agent sent to NOAA/NWS |
