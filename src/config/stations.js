// Station catalogue for Mobile Bay. All sources here are free and key-less,
// except DISL ARCOS direct access (optional, DISL_API_KEY).

export const BAY_CENTER = { lat: 30.49, lon: -87.93 }; // Point Clear / Fairhope

// NOAA CO-OPS harmonic tide prediction stations in and around Mobile Bay.
export const TIDE_STATIONS = [
  { id: "8733821", name: "Point Clear, Mobile Bay", lat: 30.4866, lon: -87.9345 },
  { id: "8735180", name: "Dauphin Island", lat: 30.25, lon: -88.075 },
  { id: "8737048", name: "Mobile State Docks", lat: 30.7046, lon: -88.0396 },
  { id: "8736897", name: "Coast Guard Sector Mobile", lat: 30.6495, lon: -88.0581 },
  { id: "8735391", name: "Dog River Bridge", lat: 30.5652, lon: -88.088 },
  { id: "8735523", name: "East Fowl River Bridge", lat: 30.4437, lon: -88.1139 },
  { id: "8738043", name: "West Fowl River Bridge", lat: 30.3766, lon: -88.1586 },
  { id: "8733502", name: "Fly Creek, Mobile Bay", lat: 30.5428, lon: -87.901 },
  { id: "8733839", name: "Meaher State Park", lat: 30.6672, lon: -87.9364 },
  { id: "8732828", name: "Weeks Bay", lat: 30.4169, lon: -87.8254 },
  { id: "8731439", name: "Gulf Shores, ICWW", lat: 30.2799, lon: -87.6843 },
  { id: "8731269", name: "Gulf State Park Pier", lat: 30.2483, lon: -87.6683 },
  { id: "8739803", name: "Bayou La Batre Bridge", lat: 30.4057, lon: -88.2477 },
];
export const DEFAULT_TIDE_STATION = "8733821";

// Live water-level gauge used to show "observed vs predicted".
export const OBSERVED_WATER_LEVEL_STATION = { id: "8735180", name: "Dauphin Island" };

// NWS
export const NWS_OBS_STATIONS = ["KBFM", "KMOB", "KJKA"]; // Mobile Downtown, Mobile Regional, Gulf Shores
export const MARINE_ZONES = {
  north: { zone: "GMZ630", name: "Northern Mobile Bay" },
  south: { zone: "GMZ631", name: "Southern Mobile Bay" },
};
export const RADAR = {
  site: "KMOB",
  loopUrl: "https://radar.weather.gov/ridge/standard/KMOB_loop.gif",
  stillUrl: "https://radar.weather.gov/ridge/standard/KMOB_0.gif",
};

/**
 * Bay "beacons" — the live observing stations. `code` values match the station
 * codes used by the CheckTheBay app. Sources are listed in priority order; for
 * each reading we take the first source with a fresh value.
 *   disl:  DISL ARCOS API station code (needs DISL_API_KEY)
 *   coops: NOAA CO-OPS station + products
 *   ndbc:  NDBC realtime station id + file types
 */
export const BEACONS = [
  {
    id: "middlebay", code: "MIDDLEBAY", name: "Middle Bay Lighthouse", type: "met_hydro",
    lat: 30.4385, lon: -88.0114, owner: "Dauphin Island Sea Lab (ARCOS)",
    sources: [
      { disl: "mb" },
      { ndbc: "MBLA1", files: ["txt"] },
      { ndbc: "EFLA1", files: ["txt"], note: "E Range Front Light (NOAA PORTS), 1 km south" },
    ],
  },
  {
    id: "dauphin", code: "DAUPHIN", name: "Dauphin Island", type: "met_hydro",
    lat: 30.2513, lon: -88.0778, owner: "Dauphin Island Sea Lab (ARCOS) / NOAA",
    sources: [
      { disl: "di" },
      { coops: "8735180", products: ["wind", "water_temperature", "air_temperature", "water_level", "air_pressure"] },
      { ndbc: "DPHA1", files: ["txt"] },
    ],
  },
  {
    id: "cedarpoint", code: "CEDARPOINT", name: "Cedar Point", type: "met_hydro",
    lat: 30.3085, lon: -88.1395, owner: "Dauphin Island Sea Lab (ARCOS)",
    sources: [{ disl: "cp" }, { ndbc: "CRTA1", files: ["txt"] }],
  },
  {
    id: "katrinacut", code: "KATRINACUT", name: "Katrina Cut", type: "met_hydro",
    lat: 30.2583, lon: -88.2131, owner: "Dauphin Island Sea Lab (ARCOS)",
    sources: [{ disl: "kc" }, { ndbc: "KATA1", files: ["txt"] }],
  },
  {
    id: "bonsecour", code: "BONSECOUR", name: "Bon Secour", type: "met_hydro",
    lat: 30.3288, lon: -87.8293, owner: "Dauphin Island Sea Lab (ARCOS)",
    sources: [{ disl: "bs" }, { ndbc: "BSCA1", files: ["txt"] }],
  },
  {
    id: "meaher", code: "MEAHER", name: "Meaher Park", type: "met_hydro",
    lat: 30.6672, lon: -87.9365, owner: "Dauphin Island Sea Lab (ARCOS)",
    sources: [{ disl: "mp" }, { ndbc: "MHPA1", files: ["txt"] }],
  },
  {
    id: "battleship", code: "BATTLESHIP", name: "Battleship Park", type: "met_hydro",
    lat: 30.6826, lon: -88.0123, owner: "Dauphin Island Sea Lab (ARCOS)",
    sources: [
      { disl: "bsp" },
      {
        coops: "8736897",
        products: ["wind", "water_temperature", "air_temperature", "water_level", "air_pressure"],
        note: "NOAA Coast Guard Sector Mobile, 4 km west",
      },
    ],
  },
  {
    id: "perdido", code: "PERDIDO", name: "Perdido Pass", type: "met_hydro",
    lat: 30.2791, lon: -87.5561, owner: "Dauphin Island Sea Lab (ARCOS)",
    sources: [{ disl: "pp" }, { ndbc: "PPTA1", files: ["txt"] }],
  },
  {
    id: "weeksbay", code: "WEEKSBAY", name: "Weeks Bay (NERRS)", type: "met_hydro",
    lat: 30.4192, lon: -87.8255, owner: "Weeks Bay NERR",
    sources: [{ ndbc: "WKXA1", files: ["txt"] }, { ndbc: "WKQA1", files: ["ocean"] }],
  },
  {
    id: "westend", code: "WESTEND", name: "West End CP", type: "met_hydro",
    lat: 30.09, lon: -88.212, owner: "Dauphin Island Sea Lab",
    sources: [{ ndbc: "42031", files: ["txt", "ocean"] }],
  },
  {
    id: "gulfstatepark", code: "GULFSTATEPARK", name: "Gulf State Park Pier", type: "met_hydro",
    lat: 30.2768, lon: -87.6312, owner: "Dauphin Island Sea Lab",
    sources: [], // no free realtime feed located yet
  },
  {
    id: "sofar", code: "SOFAR", name: "Sofar Buoy", type: "wave_buoy",
    lat: 30.092, lon: -88.212, owner: "Dauphin Island Sea Lab (Sofar Spotter)",
    sources: [{ ndbc: "42357", files: ["txt", "spec"] }],
  },
  // Extra NOAA stations (not in the app's list yet, available for map layers).
  {
    id: "fortmorgan", code: "FORTMORGAN", name: "Fort Morgan", type: "met",
    lat: 30.234, lon: -87.994, owner: "NOAA PORTS",
    sources: [
      { coops: "8734383", products: ["wind", "air_temperature", "air_pressure"] },
      { ndbc: "FRMA1", files: ["txt"] },
    ],
  },
  {
    id: "statedocks", code: "STATEDOCKS", name: "Mobile State Docks", type: "met_hydro",
    lat: 30.7046, lon: -88.0396, owner: "NOAA",
    sources: [{ coops: "8737048", products: ["water_temperature", "air_temperature", "water_level", "air_pressure"] }],
  },
  {
    id: "orangebeach", code: "ORANGEBEACH", name: "Orange Beach Buoy (44 nm SE)", type: "wave_buoy",
    lat: 30.061, lon: -87.547, owner: "NOAA NDBC",
    sources: [{ ndbc: "42012", files: ["txt", "spec"] }],
  },
];

// Stations used (in order) for the headline "bay wind" reading.
export const BAY_WIND_PRIORITY = ["middlebay", "dauphin", "fortmorgan", "battleship"];
// Stations used (in order) for the headline water temperature.
export const BAY_WATER_TEMP_PRIORITY = ["middlebay", "dauphin", "battleship", "weeksbay", "statedocks"];
