// Planning information (PRD sections 7, 11 and 17): the participant's reusable profile fields and an application's own
// copy of them ("Your information"). Pure rules shared by the planning page, the Your information step, the review page
// and the store: what each field is called, how a posted value is read and checked, how a release date is described,
// and whether two sets of values are the same.
//
// Every field is optional. A blank value is simply not filled in. A value that is filled in but doesn't fit (too long,
// line breaks or hidden formatting characters, a choice that isn't listed) is an error, and nothing is saved until it is
// fixed. The database checks the text rules again (participant_profiles_planning_text_check and
// participant_application_drafts_info_text_check).
//
// The release date and its certainty are recorded by facility staff and never read from a form. Official identity (the
// legal name and DOC number on the facility record) is not planning information at all: only staff correct it.

const UNSAFE = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;

export const PAYMENT_CHOICES = Object.freeze([
  Object.freeze({ value: "ABLE_TO_PAY", label: "I expect to be able to pay program costs" }),
  Object.freeze({ value: "PARTLY_ABLE", label: "I expect to be able to pay part of the costs" }),
  Object.freeze({ value: "NEEDS_HELP", label: "I'll need help paying" }),
  Object.freeze({ value: "UNSURE", label: "Not sure yet" }),
]);
const PAYMENT_LABELS = new Map(PAYMENT_CHOICES.map((c) => [c.value, c.label]));

const kebab = (key) => key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
const field = (spec) => Object.freeze({ ...spec, id: `plan-${kebab(spec.key)}`, info: `info${spec.key[0].toUpperCase()}${spec.key.slice(1)}` });

// In page order. `max` is in characters. `info` is the matching draft column (Prisma name).
export const PLANNING_FIELDS = Object.freeze([
  field({ key: "preferredName", label: "Preferred name", hint: "The name you'd like a program to use. Your official name stays on your facility record.", max: 100 }),
  field({ key: "destination", label: "Where you plan to live after release", hint: "A city or area, for example Bullhead City, Arizona.", max: 100 }),
  field({ key: "employmentPlan", label: "Employment plan", hint: "For example, the kind of work you plan to look for.", max: 300 }),
  field({ key: "transportationPlan", label: "Transportation plan", hint: "How you plan to get around, and anything you still need to work out.", max: 300 }),
  field({ key: "paymentAbility", label: "General ability to pay program costs", hint: "Your own general expectation. No amounts or account details.", choice: true }),
  field({ key: "communicationNeeds", label: "Language or contact needs", hint: "For example, a preferred language, an interpreter, or how a program can best reach you after release.", max: 300 }),
]);
export const PLANNING_KEYS = Object.freeze(PLANNING_FIELDS.map((f) => f.key));
export const RELEASE_ID = "plan-release-date";

// A stored value as the participant reads it (a choice's wording), or null when it isn't filled in.
export function planningText(spec, value) {
  if (value === undefined || value === null) return null;
  return spec.choice ? PAYMENT_LABELS.get(value) ?? null : String(value);
}

// The release date as recorded, always with its certainty, so an estimate never reads as confirmed. `certainty` null
// means "not included" (an application that left it out); UNKNOWN means staff have no date yet. A DATE column holds
// UTC midnight, so it is formatted in UTC (formatting in Arizona time would show the day before).
const RELEASE_FORMAT = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
export function releaseText(date, certainty) {
  if (!certainty) return null;
  if (certainty === "UNKNOWN") return "Not yet known";
  const day = RELEASE_FORMAT.format(date);
  return certainty === "CONFIRMED" ? `Confirmed: ${day}` : `Estimated: ${day} (not yet confirmed)`;
}
export const sameRelease = (a, b) => (a.certainty ?? null) === (b.certainty ?? null) && +(a.date ?? 0) === +(b.date ?? 0);

// Values (key -> stored value or null) as form strings, for showing a form again.
export function planningFormValues(values) {
  return Object.fromEntries(PLANNING_FIELDS.map((f) => [f.key, values[f.key] ?? ""]));
}

// Reads every planning field from a posted form. Returns `values` (as typed, to show again), `data` (key -> value to
// store, null when blank) and `errors` ([{ field, message }], field = the element ID), in page order.
export function readPlanning(body) {
  const values = {};
  const data = {};
  const errors = [];
  for (const f of PLANNING_FIELDS) {
    const raw = body?.[f.key];
    const fail = (message) => errors.push({ field: f.id, message: `${f.label}: ${message}` });
    if (raw !== undefined && typeof raw !== "string") {
      values[f.key] = "";
      fail("Enter a single answer.");
      continue;
    }
    const typed = (raw ?? "").replace(/\r\n?/g, "\n");
    values[f.key] = typed.slice(0, 2 * (f.max ?? 40));
    const trimmed = typed.trim();
    if (trimmed === "") {
      data[f.key] = null;
      continue;
    }
    if (f.choice) {
      if (PAYMENT_LABELS.has(typed)) data[f.key] = typed;
      else fail("Choose one of the listed answers.");
      continue;
    }
    const length = [...trimmed].length;
    if (length > f.max) fail(`Shorten this to ${f.max} characters or fewer. It has ${length} characters now.`);
    else if (UNSAFE.test(trimmed)) fail("This has line breaks or hidden formatting characters that can't be saved. Retype it on one line.");
    else data[f.key] = trimmed;
  }
  return { values, data, errors };
}

// Whether two sets of planning values (key -> value or null) are the same.
export function samePlanning(a, b) {
  return PLANNING_KEYS.every((key) => (a[key] ?? null) === (b[key] ?? null));
}
