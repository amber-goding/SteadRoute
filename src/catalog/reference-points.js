// City and ZIP reference points for distance search.
//
// DEMONSTRATION DATA. These are approximate representative coordinates
// entered by hand for the fictional demo. They are not an authoritative,
// licensed or complete dataset: selecting a permitted city/ZIP dataset is
// still an open technical decision (docs/DECISIONS.md). A reference point is
// a single representative location, not a city or ZIP boundary. Search never
// uses device location and never defaults to a correctional facility.

export const DEMO_REFERENCE_POINTS_NOTICE =
  "City and ZIP locations are approximate demonstration reference points, not an official dataset.";

const city = (name, latitude, longitude) => Object.freeze({ id: `city:${name.toLowerCase().replaceAll(" ", "-")}`, kind: "city", name, state: "AZ", latitude, longitude });
const zip = (code, area, latitude, longitude) => Object.freeze({ id: `zip:${code}`, kind: "zip", code, name: `ZIP ${code}`, area, state: "AZ", latitude, longitude });

export const DEMO_REFERENCE_POINTS = Object.freeze([
  city("Bullhead City", 35.1478, -114.5683),
  city("Fort Mohave", 35.0225, -114.5803),
  city("Mohave Valley", 34.9319, -114.5889),
  city("Kingman", 35.1894, -114.053),
  city("Lake Havasu City", 34.4839, -114.3225),
  city("Flagstaff", 35.1983, -111.6513),
  city("Prescott", 34.54, -112.4685),
  city("Phoenix", 33.4484, -112.074),
  city("Tucson", 32.2226, -110.9747),
  zip("86442", "Bullhead City", 35.095, -114.59),
  zip("86429", "Bullhead City", 35.17, -114.565),
  zip("86426", "Fort Mohave", 35.005, -114.58),
  zip("86440", "Mohave Valley", 34.92, -114.59),
  zip("86401", "Kingman", 35.22, -114.01),
  zip("85004", "Phoenix", 33.451, -112.069),
]);

const ZIP_PATTERN = /^(\d{5})(?:-\d{4})?$/;

// Arizona ZIP codes begin with 850 through 865.
function isArizonaZip(code) {
  const prefix = Number(code.slice(0, 3));
  return prefix >= 850 && prefix <= 865;
}

// Case-, punctuation- and spacing-insensitive city key. A trailing state
// ("Bullhead City, AZ" or "... Arizona") is accepted because search is
// Arizona-only.
export function normalizeCityName(value) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[.'’]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/,?\s+(az|arizona)$/, "")
    .replace(/,$/, "")
    .trim();
}

export function createPlaceIndex(points = DEMO_REFERENCE_POINTS) {
  const zips = new Map(points.filter((p) => p.kind === "zip").map((p) => [p.code, p]));
  const cities = new Map(points.filter((p) => p.kind === "city").map((p) => [normalizeCityName(p.name), p]));

  return {
    isDemo: points === DEMO_REFERENCE_POINTS,
    cityNames: [...cities.values()].map((p) => p.name),
    zipCodes: [...zips.keys()],

    // Returns { point } or { problem } where problem is one of
    // "zip-not-listed", "zip-outside-arizona", "city-not-listed".
    lookup(input) {
      const text = input.trim();
      const zipMatch = ZIP_PATTERN.exec(text);
      if (zipMatch) {
        const point = zips.get(zipMatch[1]);
        if (point) return { point };
        return { problem: isArizonaZip(zipMatch[1]) ? "zip-not-listed" : "zip-outside-arizona" };
      }
      const point = cities.get(normalizeCityName(text));
      return point ? { point } : { problem: "city-not-listed" };
    },

    byCanonical(value) {
      return zips.get(value) ?? cities.get(normalizeCityName(value)) ?? null;
    },
  };
}

// The value written back into the form and the URL for an applied place.
export function canonicalPlaceInput(point) {
  return point.kind === "zip" ? point.code : point.name;
}
