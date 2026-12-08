// Editable listing-draft values: parsing, validation, comparison and display (PRD sections 8, 9 and 10).
//
// A draft edits five field groups of one listing version and nothing else:
//   summary        the program overview
//   publicPhone    public contact phone number
//   publicWebsite  public contact website (an external reference, shown as plain text)
//   recurringCost  the mandatory recurring housing cost (state, amounts, billing period, basis, note)
//   upfrontCost    separate upfront charges (state, amount, note)
// Cost rules follow the catalog (costs.js and the listing_versions CHECK constraints): an unknown cost stores
// no amount, period or basis and is never zero; amounts are integer cents in the ORIGINAL billing period; a
// range stores both bounds; upfront charges are separate and never added to the weekly amount. A blank amount
// is never read as zero: zero must be typed. Everything else on a listing is preserved untouched.
import { recurringCostSummary, upfrontCostSummary } from "../catalog/costs.js";
import { recurringCostDetail, upfrontCost as upfrontText, money } from "../catalog/format.js";

export const DRAFT_FIELDS = Object.freeze({
  summary: "Program overview",
  publicPhone: "Public phone number",
  publicWebsite: "Public website",
  recurringCost: "Mandatory recurring housing cost",
  upfrontCost: "Upfront costs",
});
export const FIELD_KEYS = Object.freeze(Object.keys(DRAFT_FIELDS));
// The reentry acceptance proposal is a sixth group of changes in a draft and in a submission, but it is not a column of
// the listing version: its value lives in listing_reentry_proposals (listing-reentry.js), apart from the reviewer-
// confirmed value. The five groups above stay exactly the columns an editor changes; GROUP_* name every group a
// submission can list.
export const REENTRY_GROUP = "reentryAcceptance";
// The four waiting periods (work start, personal outings, visitors, phone use) are four more groups of changes, one per
// activity. Like the reentry value, each is proposed, not edited in place: a proposal lives in listing_wait_proposals
// (listing-waits.js), apart from the reviewer-confirmed value in listing_wait_periods. `group` is the key a submission
// lists and the prefix of the form fields; `factKey` is the reviewed public statement that follows the typed value.
export const WAIT_GROUPS = Object.freeze([
  Object.freeze({ activity: "WORK_START", group: "waitWorkStart", factKey: "EMPLOYMENT", label: "Waiting period for work" }),
  Object.freeze({ activity: "PERSONAL_OUTINGS", group: "waitPersonalOutings", factKey: "PERSONAL_OUTINGS", label: "Waiting period for personal outings" }),
  Object.freeze({ activity: "VISITORS", group: "waitVisitors", factKey: "VISITORS", label: "Waiting period for visitors" }),
  Object.freeze({ activity: "PHONE_USE", group: "waitPhoneUse", factKey: "PHONE_USE", label: "Waiting period for phone use" }),
]);
export const WAIT_GROUP_KEYS = Object.freeze(WAIT_GROUPS.map((g) => g.group));
export const waitGroupOf = (activity) => WAIT_GROUPS.find((g) => g.activity === activity) ?? null;
export const GROUP_LABELS = Object.freeze({
  ...DRAFT_FIELDS, [REENTRY_GROUP]: "Reentry acceptance", ...Object.fromEntries(WAIT_GROUPS.map((g) => [g.group, g.label])),
});
export const GROUP_KEYS = Object.freeze(Object.keys(GROUP_LABELS));

export const LIMITS = Object.freeze({ summary: 2000, phone: 40, website: 500, note: 500, maxCents: 100_000_000 });
export const STATES = Object.freeze({ UNKNOWN: "Not yet confirmed", CONFIRMED: "Confirmed", CONDITIONAL: "Depends on conditions" });
export const PERIODS = Object.freeze({
  DAILY: "Per day", WEEKLY: "Per week", EVERY_TWO_WEEKS: "Every two weeks", EVERY_FOUR_WEEKS: "Every four weeks", CALENDAR_MONTH: "Per calendar month",
});
export const BASES = Object.freeze({ PER_PERSON: "Per person", PER_HOUSEHOLD: "Per household" });

// The form fields, in page order, and the group each belongs to.
export const FORM_FIELDS = Object.freeze({
  summary: "summary", publicPhone: "publicPhone", publicWebsite: "publicWebsite",
  recurringState: "recurringCost", recurringAmount: "recurringCost", recurringMaxAmount: "recurringCost",
  recurringPeriod: "recurringCost", recurringBasis: "recurringCost", recurringNote: "recurringCost",
  upfrontState: "upfrontCost", upfrontAmount: "upfrontCost", upfrontNote: "upfrontCost",
});
const FIELD_MAX = Object.freeze({
  summary: LIMITS.summary, publicPhone: LIMITS.phone, publicWebsite: LIMITS.website, recurringNote: LIMITS.note, upfrontNote: LIMITS.note,
  recurringAmount: 20, recurringMaxAmount: 20, upfrontAmount: 20,
});

const codePoints = (text) => Array.from(text).length;
// Control characters other than a line break, and the bidirectional overrides that can disguise text.
const UNSAFE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f‪-‮⁦-⁩]/;
const clean = (value) => (typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : null);

// A value from the stored row, normalized so that equal content compares equal.
export function editableValues(row) {
  const orNull = (v) => (v === undefined || v === null || v === "" ? null : v);
  return {
    summary: orNull(row.summary),
    publicPhone: orNull(row.publicPhone),
    publicWebsite: orNull(row.publicWebsite),
    recurringCost: {
      state: row.recurringCostState ?? "UNKNOWN", minCents: orNull(row.recurringCostMinCents), maxCents: orNull(row.recurringCostMaxCents),
      billingPeriod: orNull(row.recurringBillingPeriod), basis: orNull(row.recurringCostBasis), note: orNull(row.recurringCostNote),
    },
    upfrontCost: { state: row.upfrontCostState ?? "UNKNOWN", cents: orNull(row.upfrontCostCents), note: orNull(row.upfrontCostNote) },
  };
}

// The listing_versions columns for a set of editable values.
export function columnsFrom(values) {
  const r = values.recurringCost;
  const u = values.upfrontCost;
  return {
    summary: values.summary, publicPhone: values.publicPhone, publicWebsite: values.publicWebsite,
    recurringCostState: r.state, recurringCostMinCents: r.minCents, recurringCostMaxCents: r.maxCents,
    recurringBillingPeriod: r.billingPeriod, recurringCostBasis: r.basis, recurringCostNote: r.note,
    upfrontCostState: u.state, upfrontCostCents: u.cents, upfrontCostNote: u.note,
  };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// The field groups whose value differs between two sets of editable values.
export const changedGroups = (from, to) => FIELD_KEYS.filter((key) => !same(from[key], to[key]));

const dollars = (cents) => (cents === null || cents === undefined ? "" : (cents / 100).toFixed(2));
// Form strings for a set of editable values.
export function formStrings(values) {
  const r = values.recurringCost;
  return {
    summary: values.summary ?? "", publicPhone: values.publicPhone ?? "", publicWebsite: values.publicWebsite ?? "",
    recurringState: r.state, recurringAmount: dollars(r.minCents),
    // A fixed price stores min = max; only a real range shows a second amount.
    recurringMaxAmount: r.maxCents !== null && r.maxCents !== r.minCents ? dollars(r.maxCents) : "",
    recurringPeriod: r.billingPeriod ?? "", recurringBasis: r.basis ?? "", recurringNote: r.note ?? "",
    upfrontState: values.upfrontCost.state, upfrontAmount: dollars(values.upfrontCost.cents), upfrontNote: values.upfrontCost.note ?? "",
  };
}

// What was typed, as safe strings for redisplay (never trusted, never interpreted).
export function echoStrings(body) {
  const out = {};
  for (const name of Object.keys(FORM_FIELDS)) {
    const value = body?.[name];
    out[name] = typeof value === "string" ? value.slice(0, (FIELD_MAX[name] ?? 40) + 40) : "";
  }
  return out;
}

// Dollars and cents into integer cents, strictly: no sign, at most two decimals, no scientific notation.
export function parseMoney(text) {
  const match = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  const cents = Number(match[1].replaceAll(",", "")) * 100 + Number((match[2] ?? "").padEnd(2, "0") || 0);
  return Number.isSafeInteger(cents) && cents <= LIMITS.maxCents ? cents : null;
}

const PRIVATE_NAME = /(^|\.)(localhost|local|internal|localdomain|lan|corp|home|intranet)$/;
export function parseWebsite(text) {
  if (/\s/.test(text) || !/^https?:\/\//i.test(text)) return null;
  let url;
  try { url = new URL(text); } catch { return null; }
  const host = url.hostname.toLowerCase();
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
  // A public name only: no address literals (private or otherwise), no single-label or internal names.
  if (!host.includes(".") || host.endsWith(".") || host.startsWith("[") || /^[\d.]+$/.test(host) || PRIVATE_NAME.test(host)) return null;
  return text;
}

function parsePhone(text) {
  if (!/^[0-9 ()+.\-xX]+$/.test(text)) return null;
  const digits = text.replace(/\D/g, "").length;
  return digits >= 10 && digits <= 15 ? text : null;
}

// Parses and validates the submitted form into editable values. Returns { values, errors }; errors is keyed by
// form field name. Nothing is saved or normalized from invalid input, and a blank amount is never zero.
export function parseForm(body) {
  const errors = {};
  const raw = {};
  for (const name of Object.keys(FORM_FIELDS)) {
    const value = body?.[name];
    if (value === undefined) raw[name] = "";
    else if (typeof value !== "string") { raw[name] = ""; errors[name] = "Enter a single value."; }
    else raw[name] = clean(value);
  }
  for (const name of Object.keys(FORM_FIELDS)) {
    if (errors[name]) continue;
    const text = raw[name];
    if (codePoints(text) > FIELD_MAX[name] && FIELD_MAX[name]) errors[name] = `Use ${FIELD_MAX[name].toLocaleString("en-US")} characters or fewer.`;
    else if (UNSAFE.test(text) || (name !== "summary" && text.includes("\n"))) errors[name] = name === "summary" ? "Remove unsupported control characters." : "Enter this on one line, without control characters.";
  }
  const values = { summary: null, publicPhone: null, publicWebsite: null, recurringCost: null, upfrontCost: null };

  if (!errors.summary) values.summary = raw.summary || null;
  if (!errors.publicPhone && raw.publicPhone) {
    if (parsePhone(raw.publicPhone)) values.publicPhone = raw.publicPhone;
    else errors.publicPhone = "Enter a phone number with 10 to 15 digits, using only digits, spaces, + ( ) - . and x for an extension.";
  }
  if (!errors.publicWebsite && raw.publicWebsite) {
    if (parseWebsite(raw.publicWebsite)) values.publicWebsite = raw.publicWebsite;
    else errors.publicWebsite = "Enter a public web address starting with http:// or https:// that has a domain name, with no spaces, sign-in details or internal address.";
  }

  // Mandatory recurring cost.
  const rState = raw.recurringState;
  if (!Object.hasOwn(STATES, rState)) errors.recurringState = "Choose whether the cost is confirmed, depends on conditions, or is not yet confirmed.";
  const amountFor = (name, label) => {
    if (errors[name] || raw[name] === "") return null;
    const cents = parseMoney(raw[name]);
    if (cents === null) errors[name] = `${label} must be dollars and cents, such as 175 or 175.50, between 0 and 1,000,000.`;
    return cents;
  };
  const min = amountFor("recurringAmount", "The amount");
  let max = amountFor("recurringMaxAmount", "The highest amount");
  const period = raw.recurringPeriod;
  const basis = raw.recurringBasis;
  if (period && !Object.hasOwn(PERIODS, period)) errors.recurringPeriod = "Choose one of the listed billing periods.";
  if (basis && !Object.hasOwn(BASES, basis)) errors.recurringBasis = "Choose one of the listed bases.";
  const recurringNote = errors.recurringNote ? null : raw.recurringNote || null;
  if (!errors.recurringState) {
    const hasAmounts = raw.recurringAmount !== "" || raw.recurringMaxAmount !== "";
    if (rState === "UNKNOWN") {
      // An unknown cost stores nothing but an optional note: never an amount, and never zero.
      const stray = hasAmounts || period || basis;
      if (stray) errors.recurringState = "An unconfirmed cost has no amount, billing period or basis. Clear them, or choose Confirmed or Depends on conditions.";
    } else if (rState === "CONFIRMED") {
      if (min === null && !errors.recurringAmount) errors.recurringAmount = "Enter the amount, or the lowest amount if it varies. A blank amount is not zero; type 0 only if there is no charge.";
      if (!period && !errors.recurringPeriod) errors.recurringPeriod = "Choose how often it is billed.";
      if (!basis && !errors.recurringBasis) errors.recurringBasis = "Choose whether the amount is per person or per household.";
      if (raw.recurringMaxAmount !== "" && min === null && !errors.recurringAmount) errors.recurringAmount = "Enter the lowest amount as well as the highest.";
    } else if (rState === "CONDITIONAL") {
      if (!recurringNote && !errors.recurringNote) errors.recurringNote = "Explain the conditions that decide the cost.";
      if (raw.recurringMaxAmount !== "" && min === null && !errors.recurringAmount) errors.recurringAmount = "Enter the lowest amount as well as the highest.";
      if (min !== null && !period && !errors.recurringPeriod) errors.recurringPeriod = "Choose how often the amount is billed.";
    }
    if (max === null && min !== null) max = min;
    if (min !== null && max !== null && min > max) errors.recurringMaxAmount = "The highest amount must be at least the lowest amount.";
  }
  if (!Object.keys(errors).some((k) => FORM_FIELDS[k] === "recurringCost")) {
    const known = rState === "UNKNOWN";
    values.recurringCost = {
      state: rState, minCents: known ? null : min, maxCents: known ? null : max,
      billingPeriod: known ? null : period || null, basis: known ? null : basis || null, note: recurringNote,
    };
  }

  // Upfront costs, separate from the recurring cost.
  const uState = raw.upfrontState;
  if (!Object.hasOwn(STATES, uState)) errors.upfrontState = "Choose whether the upfront cost is confirmed, depends on conditions, or is not yet confirmed.";
  const uCents = amountFor("upfrontAmount", "The upfront amount");
  const uNote = errors.upfrontNote ? null : raw.upfrontNote || null;
  if (!errors.upfrontState) {
    if (uState === "UNKNOWN" && raw.upfrontAmount !== "") errors.upfrontState = "An unconfirmed upfront cost has no amount. Clear it, or choose Confirmed or Depends on conditions.";
    if (uState === "CONFIRMED" && uCents === null && !errors.upfrontAmount) errors.upfrontAmount = "Enter the upfront amount. A blank amount is not zero; type 0 only if there is no upfront charge.";
    if (uState === "CONDITIONAL" && !uNote && !errors.upfrontNote) errors.upfrontNote = "Explain the conditions that decide the upfront cost.";
  }
  if (!Object.keys(errors).some((k) => FORM_FIELDS[k] === "upfrontCost")) {
    values.upfrontCost = { state: uState, cents: uState === "UNKNOWN" ? null : uCents, note: uNote };
  }
  return { values: Object.keys(errors).length ? null : values, errors };
}

// ---- Display ---------------------------------------------------------------------------------------------

const NOT_PROVIDED = "Not provided";
export function describe(key, values) {
  const value = values[key];
  if (key === "recurringCost") {
    const detail = recurringCostDetail(recurringCostSummary({ ...value, minCents: value.minCents, maxCents: value.maxCents }));
    return [detail.headline, ...(detail.detail ? [detail.detail] : [])];
  }
  if (key === "upfrontCost") return [upfrontText(upfrontCostSummary(value))];
  return [value ?? NOT_PROVIDED];
}

// A readable line set for form strings (used to show a competing editor's saved values beside typed ones).
export function describeStrings(key, s) {
  const named = (map, v) => map[v] ?? v;
  if (key === "recurringCost") {
    const range = s.recurringMaxAmount ? `$${s.recurringAmount} to $${s.recurringMaxAmount}` : s.recurringAmount ? `$${s.recurringAmount}` : "";
    return [named(STATES, s.recurringState), range, s.recurringPeriod && named(PERIODS, s.recurringPeriod), s.recurringBasis && named(BASES, s.recurringBasis), s.recurringNote].filter(Boolean);
  }
  if (key === "upfrontCost") return [named(STATES, s.upfrontState), s.upfrontAmount && `$${s.upfrontAmount}`, s.upfrontNote].filter(Boolean);
  return [s[key] || NOT_PROVIDED];
}

// The groups whose typed strings differ from the strings of the saved draft.
export function typedDifferences(saved, typed) {
  const names = (key) => Object.keys(FORM_FIELDS).filter((n) => FORM_FIELDS[n] === key);
  return FIELD_KEYS.filter((key) => names(key).some((n) => (saved[n] ?? "") !== (typed[n] ?? "")));
}

// The weekly amount the catalog derives from a confirmed recurring cost, shown to the editor as a preview.
export function weeklyPreview(values) {
  const summary = recurringCostSummary(values.recurringCost);
  if (summary.status !== "confirmed") return null;
  const range = summary.weeklyMinCents !== summary.weeklyMaxCents;
  return range ? `${money(summary.weeklyMinCents)} to ${money(summary.weeklyMaxCents)} a week` : `${money(summary.weeklyMaxCents)} a week`;
}
