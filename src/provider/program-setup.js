// Recording a new program and its Arizona location (PRD sections 8, 10 and 23). Only a provider manager whose current,
// verified assignment covers the WHOLE organization records a program for it: a program-scoped manager's authority is
// that one program, and a program they recorded would fall outside it. The organization must be active and fictional
// (development and demonstration records only).
//
// Recording a program publishes nothing and grants nothing. It creates the program, a public location record and their
// program-location, with no listing version: the public catalog reads only published versions, so participants can't find
// the program in search or open its profile until a listing editor drafts its first listing and a different designated
// reviewer publishes it. Provider interactions are not turned on: inquiries and applications stay off, exactly as the
// seeded participating listing without channels (PARTICIPATING, both off).
//
// Location boundaries: the city and an optional Arizona ZIP code only. No street address and no exact coordinates are
// collected. The public coordinates are the stored, approximate reference point for the ZIP or, failing that, the city
// (GENERALIZED, the same demonstration reference points search uses), and are left unknown otherwise, so an unlisted place
// never matches a distance search. Device location is never used.
import { StaffProblem, changed, denied, idPattern } from "../staff/common.js";
import { DEMO_REFERENCE_POINTS, normalizeCityName } from "../catalog/reference-points.js";

export const MANAGER = "PROVIDER_MANAGER";
export const SETUP_LIMITS = Object.freeze({ name: 200, city: 100 });
export const CATEGORIES = Object.freeze({ TRANSITIONAL_HOUSING: "Transitional housing", SOBER_LIVING: "Sober living" });
export const SETUP_FIELDS = Object.freeze(["name", "category", "city", "postalCode", "confirm"]);

// Control characters (a line break included) and the bidirectional overrides that can disguise text.
const UNSAFE = /[\u0000-\u001f\u007f‪-‮⁦-⁩]/;
const CITY = /^\p{L}[\p{L}\p{M} .'’-]*$/u;
const ZIP = /^(\d{5})(?:-\d{4})?$/;
const codePoints = (text) => Array.from(text).length;
const oneLine = (value) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : null);

// Arizona ZIP codes begin with 850 through 865 (the same rule search uses).
const isArizonaZip = (code) => Number(code.slice(0, 3)) >= 850 && Number(code.slice(0, 3)) <= 865;

const zipPoints = new Map(DEMO_REFERENCE_POINTS.filter((p) => p.kind === "zip").map((p) => [p.code, p]));
const cityPoints = new Map(DEMO_REFERENCE_POINTS.filter((p) => p.kind === "city").map((p) => [normalizeCityName(p.name), p]));

// The reference point a new location's public, generalized coordinates come from, or null (distance stays unknown).
export function referencePointFor(city, postalCode) {
  const zip = postalCode ? zipPoints.get(postalCode) : null;
  if (zip) return { point: zip, basis: `the approximate reference point for ZIP ${zip.code}` };
  const named = cityPoints.get(normalizeCityName(city));
  return named ? { point: named, basis: `the approximate reference point for ${named.name}` } : null;
}

// What was typed, as safe strings for redisplay (never trusted, never interpreted).
export function echoSetup(body) {
  const out = {};
  for (const name of ["name", "category", "city", "postalCode"]) out[name] = typeof body?.[name] === "string" ? body[name].slice(0, 260) : "";
  out.confirm = body?.confirm === "yes";
  return out;
}

// Parses and validates the form. Returns { values, errors } with errors keyed by form field name.
export function parseSetup(body) {
  const errors = {};
  const raw = {};
  for (const name of ["name", "category", "city", "postalCode"]) {
    const value = body?.[name];
    if (value !== undefined && typeof value !== "string") { errors[name] = "Enter a single value."; raw[name] = ""; }
    else raw[name] = typeof value === "string" ? value : "";
  }
  const name = oneLine(raw.name);
  if (!errors.name) {
    if (!name) errors.name = "Enter the program's name as participants should see it.";
    else if (codePoints(name) > SETUP_LIMITS.name) errors.name = `Use ${SETUP_LIMITS.name} characters or fewer.`;
    else if (UNSAFE.test(raw.name.trim())) errors.name = "Enter the name on one line, without control characters.";
  }
  if (!errors.category && !Object.hasOwn(CATEGORIES, raw.category)) errors.category = "Choose transitional housing or sober living.";
  const city = oneLine(raw.city);
  if (!errors.city) {
    if (!city) errors.city = "Enter the Arizona city or town where the program is.";
    else if (codePoints(city) > SETUP_LIMITS.city) errors.city = `Use ${SETUP_LIMITS.city} characters or fewer.`;
    else if (UNSAFE.test(raw.city.trim())) errors.city = "Enter the city on one line, without control characters.";
    else if (!CITY.test(city)) errors.city = "Enter only the city or town name, using letters, spaces, hyphens, apostrophes and periods. Don't enter a street address.";
    else if (/\s(az|arizona)$/i.test(city)) errors.city = "Enter only the city or town name. The state is always Arizona.";
  }
  const zipText = oneLine(raw.postalCode);
  let postalCode = null;
  if (!errors.postalCode && zipText) {
    const match = ZIP.exec(zipText);
    if (!match) errors.postalCode = "Enter a 5-digit ZIP code, such as 86401, or leave it blank.";
    else if (!isArizonaZip(match[1])) errors.postalCode = "Enter an Arizona ZIP code (they begin with 850 to 865). Listings in SteadRoute are in Arizona only.";
    else postalCode = match[1];
  }
  // A listed ZIP belongs to one place: a city that names a different listed place is a mistake, not a choice.
  if (!errors.city && postalCode && zipPoints.has(postalCode) && normalizeCityName(zipPoints.get(postalCode).area) !== normalizeCityName(city)) {
    errors.postalCode = `ZIP ${postalCode} is recorded for ${zipPoints.get(postalCode).area}, not ${city}. Check the city or the ZIP code.`;
  }
  if (body?.confirm !== "yes") errors.confirm = "Confirm that this program is operated by this organization and is located in Arizona.";
  if (Object.keys(errors).length) return { values: null, errors };
  return { values: { name, category: raw.category, city, postalCode }, errors };
}

// The organizations an actor may record programs for: those where the actor currently holds a verified, organization-wide
// provider manager assignment, and the organization is active and fictional. Read in the caller's transaction.
export async function setupOrganizations(tx, grants) {
  const ids = grants.filter((g) => g.permissionGroup === MANAGER && g.scopeType === "ORGANIZATION").map((g) => g.organizationId);
  if (!ids.length) return [];
  const rows = await tx.organization.findMany({
    where: { id: { in: ids }, status: "ACTIVE", isFictional: true }, select: { id: true, legalName: true, publicName: true }, orderBy: [{ legalName: "asc" }, { id: "asc" }],
  });
  return rows.map((o) => ({ id: o.id, name: o.publicName ?? o.legalName, legalName: o.legalName }));
}

// The organization the URL names, if the actor may record programs for it. One uniform denial otherwise.
export async function setupOrganization(tx, grants, organizationId) {
  if (typeof organizationId !== "string" || !idPattern.test(organizationId)) throw denied();
  const found = (await setupOrganizations(tx, grants)).find((o) => o.id === organizationId.toLowerCase());
  if (!found) throw denied();
  return found;
}

// Records the program, its public location and their program-location, attributed to the manager. A program name already
// used in the organization is refused (a second, simultaneous request with the same name is refused by the unique index).
export async function recordProgram(tx, actor, organization, body, now) {
  const { values, errors } = parseSetup(body);
  if (!values) throw new StaffProblem("invalid", "Check the highlighted fields.", errors);
  const existing = await tx.program.findFirst({ where: { organizationId: organization.id, name: values.name }, select: { id: true } });
  if (existing) throw new StaffProblem("invalid", "Check the highlighted fields.", { name: `${organization.name} already has a program named “${values.name}”. Nothing was recorded.` });
  const reference = referencePointFor(values.city, values.postalCode);
  const program = await tx.program.create({
    data: { organizationId: organization.id, name: values.name, category: values.category, createdById: actor.id, createdAt: now },
    select: { id: true, name: true },
  });
  const location = await tx.location.create({
    data: {
      city: values.city, state: "AZ", postalCode: values.postalCode, isFictional: true, createdAt: now,
      ...(reference
        ? { publicLatitude: reference.point.latitude.toFixed(6), publicLongitude: reference.point.longitude.toFixed(6), coordinatePrecision: "GENERALIZED" }
        : {}),
    },
    select: { id: true },
  });
  const place = await tx.programLocation.create({
    data: { programId: program.id, locationId: location.id, participationStatus: "PARTICIPATING", inquiriesEnabled: false, applicationsEnabled: false, createdById: actor.id, createdAt: now },
    select: { id: true },
  });
  return { programId: program.id, programLocationId: place.id, name: program.name, city: values.city, distance: reference?.basis ?? null };
}

export { changed };
