// Approximate straight-line (great-circle) distance between two stored
// points, using the haversine formula on a spherical Earth. This is not a
// driving or transit distance and is shown to people only as an
// approximation.

const EARTH_RADIUS_MILES = 3958.7613;
const toRadians = (degrees) => (degrees * Math.PI) / 180;

export function hasCoordinates(point) {
  return Number.isFinite(point?.latitude) && Number.isFinite(point?.longitude);
}

export function distanceMiles(from, to) {
  if (!hasCoordinates(from) || !hasCoordinates(to)) return null;
  const dLat = toRadians(to.latitude - from.latitude);
  const dLon = toRadians(to.longitude - from.longitude);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRadians(from.latitude)) * Math.cos(toRadians(to.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(a)));
}
