// NOAA National Data Buoy Center realtime files — free, no key.
// Carries NOAA buoys plus partner networks such as Dauphin Island Sea Lab's ARCOS.
// Format docs: https://www.ndbc.noaa.gov/faq/measdes.shtml
import { fetchText, HttpError } from "../lib/http.js";

const BASE = "https://www.ndbc.noaa.gov/data/realtime2";

/**
 * Parse an NDBC realtime2 text file (.txt, .spec, .ocean …) into rows of
 * { time: ms, [COLUMN]: number|string|null }, newest first. "MM" means missing.
 */
export function parseRealtime(text) {
  const lines = String(text || "").split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2 || !lines[0].startsWith("#")) return [];
  const header = lines[0].replace(/^#/, "").trim().split(/\s+/);
  const rows = [];
  for (const line of lines) {
    if (line.startsWith("#")) continue;
    const cols = line.trim().split(/\s+/);
    if (cols.length < 5) continue;
    const [yy, mm, dd, hh, mi] = cols.map(Number);
    const time = Date.UTC(yy, mm - 1, dd, hh, mi);
    if (!Number.isFinite(time)) continue;
    const row = { time };
    header.forEach((name, i) => {
      if (i < 5) return;
      const raw = cols[i];
      if (raw === undefined || raw === "MM") row[name] = null;
      else {
        const n = Number(raw);
        row[name] = Number.isFinite(n) ? n : raw;
      }
    });
    rows.push(row);
  }
  rows.sort((a, b) => b.time - a.time);
  return rows;
}

/**
 * Newest non-missing value per column, ignoring anything older than maxAgeMs.
 * Returns { COLUMN: { value, time } }.
 */
export function latestValues(rows, columns, { maxAgeMs = 3 * 3600 * 1000, now = Date.now() } = {}) {
  const out = {};
  for (const col of columns) {
    const row = rows.find((r) => r[col] !== null && r[col] !== undefined);
    if (row && now - row.time <= maxAgeMs) out[col] = { value: row[col], time: row.time };
  }
  return out;
}

/** Fetch and parse one realtime file. Missing files (404) return []. */
export async function getRealtime(stationId, ext = "txt") {
  try {
    const text = await fetchText(`${BASE}/${stationId.toUpperCase()}.${ext}`);
    return parseRealtime(text);
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) return [];
    throw err;
  }
}
