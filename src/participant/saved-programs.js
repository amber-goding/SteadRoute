// Participant saved programs (PRD section 23, milestone 3): a personal
// shortlist of program-location references.
//
// Only references are stored: the participant (from the session, never from
// the request), the program-location and the time. Search criteria,
// household, employment, accessibility and other preferences are never saved.
// Saving grants no inquiry, application or consent.
//
// Every read and change starts from the participant session cookie and the
// full session eligibility check. A change also needs the form token for that
// exact action and program, and the store repeats the session and eligibility
// check atomically with the change, so one that went stale during an awaited
// lookup (expiry, suspension, transfer) writes nothing. What a page shows after a change is read back from
// the store, so a failed or stale change never displays an unconfirmed
// success.
import { actionToken } from "../auth/browser-tokens.js";
import { sameSecret, tokenDigest } from "../auth/secrets.js";
import { findVisibleProfile, isProgramLocationId } from "../catalog/profile.js";
import { isSearchable } from "../catalog/search.js";
import { stackFrames } from "../log-safety.js";

// Form button names that carry the program-location ID.
export const SAVE_FIELD = "save";
export const REMOVE_FIELD = "unsave";

const text = (value) => {
  const v = Array.isArray(value) ? value[0] : value;
  return typeof v === "string" ? v : null;
};

// { action, programLocationId } from a posted form, or null when it names
// neither action or both.
export function readSavedAction(body) {
  const save = text(body?.[SAVE_FIELD]);
  const remove = text(body?.[REMOVE_FIELD]);
  if ((save === null) === (remove === null)) return null;
  return save !== null ? { action: "save", programLocationId: save } : { action: "remove", programLocationId: remove };
}

const notice = (status, kind, message, programLocationId = null) => ({ status, kind, message, programLocationId });
const SESSION_ENDED = "Your session ended. Sign in again to save programs.";
const UNAVAILABLE_TO_SAVE = "This program is no longer available to save.";

export function createSavedPrograms({ store, auth, catalog, cookies, logger = null }) {
  const signedOut = (message = null) => ({ enabled: true, signedIn: false, count: 0, entries: [], ids: new Set(), notice: message });

  function signedIn(token, session, entries) {
    return {
      enabled: true,
      signedIn: true,
      facilityName: session.facility.name,
      entries,
      count: entries.length,
      ids: new Set(entries.map((entry) => entry.programLocationId)),
      // Each form carries a token for its exact action and program, bound to this session.
      csrf: (action, programLocationId) => actionToken(`saved:${action}:${programLocationId}`, token),
      notice: null,
    };
  }

  // The participant's current state for rendering: signed out unless a live,
  // eligible participant session is presented.
  async function viewer(req) {
    const token = cookies.sessionToken(req);
    const session = token ? await auth.readSession(token) : null;
    if (!session) return signedOut();
    return signedIn(token, session, await store.listSavedPrograms(session.accountId));
  }

  // Runs one save or removal request and returns the HTTP status and the
  // viewer to render, with the outcome message on it.
  async function act(req, { action, programLocationId, csrf }) {
    const token = cookies.sessionToken(req);
    let current = signedOut();
    const finish = (message) => ({ status: message.status, viewer: { ...current, notice: message } });
    try {
      const session = token ? await auth.readSession(token) : null;
      if (!session) {
        return finish(notice(401, "error", token ? SESSION_ENDED : "Sign in to save programs.", programLocationId));
      }
      current = signedIn(token, session, await store.listSavedPrograms(session.accountId));
      if (!sameSecret(csrf, actionToken(`saved:${action}:${programLocationId}`, token))) {
        return finish(notice(403, "error", "This action could not be verified, so nothing was changed. Try again.", programLocationId));
      }
      if (!isProgramLocationId(programLocationId)) {
        return finish(notice(404, "error", "This program isn't available.", null));
      }
      const now = catalog.now();
      const profile = await findVisibleProfile(catalog, programLocationId, { now });
      const name = profile?.listing.programName ?? null;
      // The session was verified above, before the awaited catalog lookup, so
      // that check can be stale. The store judges the session (expiry) and the
      // account, facility and agency again, atomically with the change, at
      // this reading of the auth clock, which is also the saved time.
      const change = () => ({ tokenHash: tokenDigest(token), accountId: session.accountId, programLocationId, now: auth.now() });

      let outcome;
      if (action === "save") {
        // Only a program visible right now can be added, whatever the page showed.
        if (!profile) return finish(notice(404, "error", UNAVAILABLE_TO_SAVE, programLocationId));
        outcome = await store.saveProgram(change());
      } else {
        outcome = await store.removeSavedProgram(change());
      }
      if (outcome.status === "session") {
        current = signedOut();
        return finish(notice(401, "error", SESSION_ENDED, programLocationId));
      }
      if (outcome.status === "unavailable") return finish(notice(404, "error", UNAVAILABLE_TO_SAVE, programLocationId));

      current = signedIn(token, session, await store.listSavedPrograms(session.accountId));
      const label = name ?? "This program";
      const message = {
        saved: `Saved ${label}. It is in your saved programs.`,
        exists: `${label} was already in your saved programs.`,
        removed: `Removed ${name ?? "the program"} from your saved programs.`,
        absent: "That program was already removed from your saved programs.",
      }[outcome.status];
      return finish(notice(200, outcome.status === "saved" || outcome.status === "removed" ? "success" : "info", message, programLocationId));
    } catch (error) {
      logger?.error("Saved programs request failed", { errorName: error?.name, errorCode: error?.code, frames: stackFrames(error) });
      return finish(notice(503, "error", "We couldn't confirm that change, so your saved programs may not have changed. Open your saved programs to check, then try again.", programLocationId));
    }
  }

  // The shortlist for My workspace: one entry per saved reference, in saved
  // order. An entry whose listing is not visible now (unpublished, expired,
  // removed) is a minimal unavailable entry: nothing from the listing, only
  // the reference and when it was saved. It reopens as a normal entry if the
  // listing becomes current again.
  async function shortlist(current) {
    if (!current.signedIn || current.entries.length === 0) return [];
    const now = catalog.now();
    const listings = await catalog.listPublished({ now });
    const visible = new Map(listings.filter((listing) => isSearchable(listing, now)).map((listing) => [listing.programLocationId, listing]));
    return current.entries.map(({ programLocationId, savedAt }) => {
      const listing = visible.get(programLocationId);
      return listing ? { available: true, programLocationId, savedAt, listing } : { available: false, programLocationId, savedAt };
    });
  }

  return { viewer, act, shortlist, attach: async (req, res, next) => { res.locals.saved = await viewer(req); next(); } };
}

// Stand-in when participant access is not configured: no save controls.
export const NO_SAVED_PROGRAMS = Object.freeze({
  viewer: async () => null,
  act: async () => ({ status: 404, viewer: null }),
  shortlist: async () => [],
  attach: (req, res, next) => next(),
});
