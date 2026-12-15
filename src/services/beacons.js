// Live bay "beacons": merges DISL ARCOS, NOAA CO-OPS and NDBC into one reading per station.
import { BEACONS } from "../config/stations.js";
import { THRESHOLDS } from "../config/thresholds.js";
import { cached } from "../lib/cache.js";
import { cToF, hPaToInHg, msToKts, mToFt, round, toCardinal, bayStatus } from "../lib/units.js";
import * as coops from "../sources/coops.js";
import * as ndbc from "../sources/ndbc.js";
import * as disl from "../sources/disl.js";

const SOURCE_TTL = 5 * 60 * 1000;
// Readers look back this far so we can report *when* a station last reported;
// anything older than THRESHOLDS.staleAfterMinutes is then nulled and flagged stale.
const MET_MAX_AGE = 6 * 3600 * 1000;
const HYD_MAX_AGE = 6 * 3600 * 1000;
const STALE_MS = THRESHOLDS.staleAfterMinutes * 60 * 1000;
// Fields that make a station useful to a boater; pressure alone does not count as online.
const CORE_FIELDS = ["windKts", "waterTempF", "waterLevelFt", "waveHeightFt", "airTempF"];

// Fields that must come from the same instrument as a group.
const GROUPS = {
  wind: ["windKts", "gustKts", "windDirDeg"],
  waves: ["waveHeightFt", "wavePeriodS", "waveDirDeg", "swellHeightFt", "windWaveHeightFt", "waveSteepness"],
};
const SINGLE_FIELDS = [
  "airTempF", "waterTempF", "salinityPsu", "waterLevelFt", "pressureInHg", "humidity",
  "dissolvedOxygenMgL", "dissolvedOxygenPct", "turbidity", "ph", "visibilityNmi",
];
const HYDRO_FIELDS = new Set(["waterTempF", "salinityPsu", "dissolvedOxygenMgL", "dissolvedOxygenPct", "turbidity", "ph"]);

// ---- per-source readers: each returns { field: { value, time } } ----

function fromNdbcRows(rows, map, maxAge) {
  const vals = ndbc.latestValues(rows, Object.keys(map), { maxAgeMs: maxAge });
  const out = {};
  for (const [col, [field, convert]] of Object.entries(map)) {
    if (vals[col]) out[field] = { value: convert(vals[col].value), time: vals[col].time };
  }
  return out;
}

const id = (v) => v;
const NDBC_TXT = {
  WSPD: ["windKts", msToKts], GST: ["gustKts", msToKts], WDIR: ["windDirDeg", id],
  ATMP: ["airTempF", cToF], WTMP: ["waterTempF", cToF], PRES: ["pressureInHg", hPaToInHg],
  WVHT: ["waveHeightFt", mToFt], DPD: ["wavePeriodS", id], MWD: ["waveDirDeg", id],
  TIDE: ["waterLevelFt", id], VIS: ["visibilityNmi", id],
};
const NDBC_SPEC = {
  WVHT: ["waveHeightFt", mToFt], SwH: ["swellHeightFt", mToFt], WWH: ["windWaveHeightFt", mToFt],
  STEEPNESS: ["waveSteepness", (s) => (typeof s === "string" ? s.toLowerCase() : null)],
};
const NDBC_OCEAN = {
  OTMP: ["waterTempF", cToF], SAL: ["salinityPsu", id], O2PPM: ["dissolvedOxygenMgL", id],
  "O2%": ["dissolvedOxygenPct", id], TURB: ["turbidity", id], PH: ["ph", id],
};

async function readNdbc(src) {
  const out = {};
  for (const ext of src.files) {
    const rows = await cached(`ndbc:${src.ndbc}:${ext}`, SOURCE_TTL, () => ndbc.getRealtime(src.ndbc, ext));
    const map = ext === "spec" ? NDBC_SPEC : ext === "ocean" ? NDBC_OCEAN : NDBC_TXT;
    Object.assign(out, fromNdbcRows(rows, map, ext === "ocean" ? HYD_MAX_AGE : MET_MAX_AGE));
  }
  return out;
}

async function readCoops(src) {
  const out = {};
  const now = Date.now();
  const results = await Promise.allSettled(
    src.products.map((p) => cached(`coops:${src.coops}:${p}`, SOURCE_TTL, () => coops.getLatest(src.coops, p)))
  );
  src.products.forEach((product, i) => {
    const r = results[i].status === "fulfilled" ? results[i].value : null;
    if (!r || r.t == null) return;
    const time = r.t * 1000;
    if (now - time > MET_MAX_AGE) return;
    if (product === "wind") {
      if (r.speedKts != null) out.windKts = { value: r.speedKts, time };
      if (r.gustKts != null) out.gustKts = { value: r.gustKts, time };
      if (r.dirDeg != null) out.windDirDeg = { value: r.dirDeg, time };
    } else if (r.value != null) {
      const field = {
        water_temperature: "waterTempF",
        air_temperature: "airTempF",
        water_level: "waterLevelFt",
        air_pressure: "pressureInHg",
      }[product];
      const value = product === "air_pressure" ? hPaToInHg(r.value) : r.value;
      out[field] = { value, time };
    }
  });
  return out;
}

async function readDisl(src) {
  if (!disl.dislEnabled()) return {};
  const out = {};
  const [met, hyd] = await Promise.all([
    cached(`disl:${src.disl}:met`, SOURCE_TTL, () => disl.readStation(src.disl, "met")),
    cached(`disl:${src.disl}:hyd`, SOURCE_TTL, () => disl.readStation(src.disl, "hyd")),
  ]);
  const now = Date.now();
  const pick = (rows, col, field, convert, maxAge) => {
    const row = rows.find((r) => r[col] !== null && r[col] !== undefined);
    if (row && now - row.time <= maxAge) out[field] = { value: convert(row[col]), time: row.time };
  };
  pick(met, "windspeed1", "windKts", id, MET_MAX_AGE);
  pick(met, "winddir1", "windDirDeg", id, MET_MAX_AGE);
  pick(met, "airtemp1", "airTempF", cToF, MET_MAX_AGE);
  pick(met, "bar_pressure1", "pressureInHg", id, MET_MAX_AGE);
  pick(met, "relhumid1_avg", "humidity", id, MET_MAX_AGE);
  pick(hyd, "watertemp1_avg", "waterTempF", cToF, HYD_MAX_AGE);
  pick(hyd, "salinity1_avg", "salinityPsu", id, HYD_MAX_AGE);
  pick(hyd, "dis_oxy2_avg", "dissolvedOxygenMgL", id, HYD_MAX_AGE);
  pick(hyd, "dis_oxy1_avg", "dissolvedOxygenPct", id, HYD_MAX_AGE);
  pick(hyd, "turbidity1_avg", "turbidity", id, HYD_MAX_AGE);
  return out;
}

function sourceLabel(src) {
  if (src.disl) return `DISL ARCOS (${src.disl})`;
  if (src.coops) return `NOAA CO-OPS ${src.coops}`;
  return `NOAA NDBC ${src.ndbc}`;
}

async function readSource(src) {
  if (src.disl) return readDisl(src);
  if (src.coops) return readCoops(src);
  if (src.ndbc) return readNdbc(src);
  return {};
}

const DIGITS = {
  windKts: 1, gustKts: 1, windDirDeg: 0, airTempF: 1, waterTempF: 1, salinityPsu: 1,
  waterLevelFt: 2, pressureInHg: 2, humidity: 0, dissolvedOxygenMgL: 1, dissolvedOxygenPct: 0,
  turbidity: 1, ph: 2, visibilityNmi: 1, waveHeightFt: 1, wavePeriodS: 0, waveDirDeg: 0,
  swellHeightFt: 1, windWaveHeightFt: 1,
};

/** Merge readings from prioritized sources into one station reading. */
export function mergeReadings(perSource) {
  const readings = {};
  const sources = {};
  const take = (field, entry, label) => {
    readings[field] = typeof entry.value === "number" ? round(entry.value, DIGITS[field] ?? 2) : entry.value;
    sources[field] = { source: label, observedAt: new Date(entry.time).toISOString() };
  };
  // Grouped fields: first source that has the group's lead field supplies the whole group.
  for (const fields of Object.values(GROUPS)) {
    const hit = perSource.find(({ values }) => values[fields[0]]);
    if (hit) for (const f of fields) if (hit.values[f]) take(f, hit.values[f], hit.label);
  }
  for (const f of SINGLE_FIELDS) {
    const hit = perSource.find(({ values }) => values[f]);
    if (hit) take(f, hit.values[f], hit.label);
  }
  return { readings, sources };
}

/**
 * Split one source's values into fresh and stale, and drop placeholder wind
 * (speed 0 with no gust and no direction: the sensor is reporting a fill value, not calm).
 */
export function screenValues(values, now = Date.now()) {
  const fresh = {};
  const stale = {};
  const unavailable = {};
  for (const [field, entry] of Object.entries(values)) {
    (now - entry.time <= STALE_MS ? fresh : stale)[field] = entry;
  }
  // Gust and direction only count if they come from the same report as the speed.
  if (fresh.windKts) {
    for (const f of ["gustKts", "windDirDeg"]) {
      if (fresh[f] && Math.abs(fresh[f].time - fresh.windKts.time) > 15 * 60 * 1000) delete fresh[f];
    }
  }
  if (fresh.windKts && fresh.windKts.value === 0 && !fresh.gustKts && !fresh.windDirDeg) {
    for (const f of GROUPS.wind) delete fresh[f];
    unavailable.windKts = "placeholder";
  }
  return { fresh, stale, unavailable };
}

async function buildBeacon(beacon, now = Date.now()) {
  const settled = await Promise.allSettled(beacon.sources.map(readSource));
  const errors = [];
  const perSource = [];
  const staleFields = {};
  const unavailableFields = {};
  settled.forEach((r, i) => {
    const label = sourceLabel(beacon.sources[i]) + (beacon.sources[i].note ? ` — ${beacon.sources[i].note}` : "");
    if (r.status !== "fulfilled") {
      errors.push(`${label}: ${r.reason?.message || r.reason}`);
      return;
    }
    const { fresh, stale, unavailable } = screenValues(r.value, now);
    perSource.push({ label, values: fresh });
    for (const [f, e] of Object.entries(stale)) {
      const t = new Date(e.time).toISOString();
      if (!staleFields[f] || staleFields[f] < t) staleFields[f] = t;
    }
    Object.assign(unavailableFields, unavailable);
  });
  const { readings, sources } = mergeReadings(perSource);
  // A field we have fresh data for is neither stale nor unavailable.
  for (const f of Object.keys(readings)) {
    delete staleFields[f];
    delete unavailableFields[f];
  }
  const times = Object.values(sources).map((s) => Date.parse(s.observedAt));
  const latest = times.length ? Math.max(...times) : null;
  const staleTimes = Object.values(staleFields).map(Date.parse);
  const lastObserved = Math.max(latest ?? 0, ...staleTimes, 0) || null;
  const online = CORE_FIELDS.some((f) => readings[f] != null);
  const dataStatus = online ? "ok" : staleTimes.length || latest ? "stale" : "unavailable";
  const windDirText = toCardinal(readings.windDirDeg);
  let offlineReason = null;
  if (!online) {
    if (lastObserved) {
      const mins = Math.round((now - lastObserved) / 60000);
      offlineReason = `No reading in the last ${THRESHOLDS.staleAfterMinutes} min (last ${mins >= 120 ? `${Math.round(mins / 60)} h` : `${mins} min`} ago)`;
    } else if (unavailableFields.windKts === "placeholder") {
      offlineReason = "Wind sensor reporting placeholder values";
    } else if (!beacon.sources.length || beacon.sources.every((s) => s.disl && !disl.dislEnabled())) {
      offlineReason = "No public realtime feed";
    } else {
      offlineReason = "Station not reporting";
    }
  }
  return {
    id: beacon.id,
    code: beacon.code,
    name: beacon.name,
    type: beacon.type,
    lat: beacon.lat,
    lon: beacon.lon,
    owner: beacon.owner,
    online,
    dataStatus,
    stale: dataStatus === "stale",
    ...(offlineReason ? { offlineReason } : {}),
    timestamp: latest ? new Date(latest).toISOString() : null,
    ageMinutes: latest ? Math.round((now - latest) / 60000) : null,
    lastObservedAt: lastObserved ? new Date(lastObserved).toISOString() : null,
    status: bayStatus(readings.windKts, readings.waveHeightFt),
    // Every reading field is present; missing/stale ones are null, never 0.
    ...Object.fromEntries(Object.keys(DIGITS).map((f) => [f, null])),
    ...readings,
    windDir: windDirText,
    windDirText,
    sources,
    staleFields,
    unavailableFields,
    ...(errors.length ? { errors } : {}),
  };
}

export async function getBeacons() {
  return cached("beacons:all", 2 * 60 * 1000, async () => {
    const list = await Promise.all(BEACONS.map((b) => buildBeacon(b)));
    return { updatedAt: new Date().toISOString(), dislDirect: disl.dislEnabled(), stations: list };
  });
}

export async function getBeacon(idOrCode) {
  const key = String(idOrCode).toLowerCase();
  const { stations } = await getBeacons();
  return stations.find((s) => s.id === key || s.code.toLowerCase() === key) || null;
}

/** Drop-in for the app's `${API}/arcos/realtime/${CODE}.json` call. */
export function toArcosRealtimeShape(b) {
  return {
    station: b.code,
    name: b.name,
    lat: b.lat,
    lon: b.lon,
    online: b.online,
    dataStatus: b.dataStatus,
    offlineReason: b.offlineReason ?? null,
    lastObservedAt: b.lastObservedAt,
    count: 1,
    data: [
      {
        timestamp: b.timestamp,
        wind_speed_kts: b.windKts ?? null,
        wind_gust_kts: b.gustKts ?? null,
        wind_direction: b.windDirText ?? null,
        wind_direction_deg: b.windDirDeg ?? null,
        air_temp_f: b.airTempF ?? null,
        water_temp_f: b.waterTempF ?? null,
        salinity: b.salinityPsu ?? null,
        water_level_ft: b.waterLevelFt ?? null,
        pressure_inhg: b.pressureInHg ?? null,
        wave_height_ft: b.waveHeightFt ?? null,
        wave_period_s: b.wavePeriodS ?? null,
        wave_direction_deg: b.waveDirDeg ?? null,
      },
    ],
  };
}

/** Shape the app's Sofar buoy card expects. */
export function toWaveBuoyShape(b) {
  return {
    id: b.id,
    code: b.code,
    name: b.name,
    type: b.type,
    lat: b.lat,
    lon: b.lon,
    timestamp: b.timestamp,
    significantWaveHeightFt: b.waveHeightFt ?? null,
    dominantPeriodS: b.wavePeriodS ?? null,
    waveDirectionDeg: b.waveDirDeg ?? null,
    surfaceTempF: b.waterTempF ?? null,
    surfacePressureInHg: b.pressureInHg ?? null,
    status: b.status,
    online: b.online,
    dataStatus: b.dataStatus,
    offlineReason: b.offlineReason ?? null,
    lastObservedAt: b.lastObservedAt,
  };
}
