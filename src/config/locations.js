// The app's "Home Location" choices, mapped to the nearest NOAA tide station and NWS bay zone.
// The app sends ?location=<id>; without one we use DEFAULT_LOCATION_ID's station and GMZ631.
export const HOME_LOCATIONS = [
  { id: "fairhope", name: "Fairhope Pier", tideStation: "8733502", marineZone: "GMZ630" },
  { id: "flycreek", name: "Fly Creek", tideStation: "8733502", marineZone: "GMZ630" },
  { id: "dauphin", name: "Dauphin Island Marina", tideStation: "8735180", marineZone: "GMZ631" },
  { id: "dogriver", name: "Dog River Marina", tideStation: "8735391", marineZone: "GMZ630" },
  { id: "meaher", name: "Meaher Park", tideStation: "8733839", marineZone: "GMZ630" },
  { id: "bonsecour", name: "Bon Secour", tideStation: "8732828", marineZone: "GMZ631" },
];

export const DEFAULT_LOCATION = { id: "bay", name: "Mobile Bay", tideStation: "8733821", marineZone: "GMZ631" };

export function resolveLocation(id) {
  if (!id) return DEFAULT_LOCATION;
  return HOME_LOCATIONS.find((l) => l.id === String(id).toLowerCase()) || DEFAULT_LOCATION;
}
