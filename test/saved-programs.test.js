// Participant saved programs over HTTP, on the fictional demo store and the demo catalog (in memory; the
// database store has its own file). Covers the explicit authenticated save and removal from results and
// program pages, the My workspace shortlist, ownership, session and token checks on every change, repeated and
// simultaneous requests, failed writes, unavailable listings and the data boundary.
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as data from "../prisma/seed-data.js";
import { createDemoParticipantStore, DEMO_DOC_NUMBER, DEMO_FACILITIES } from "../src/auth/demo-store.js";
import { ABSOLUTE_MS, IDLE_MS, createParticipantAuth } from "../src/auth/participant-auth.js";
import { participantCookies } from "../src/auth/participant-cookies.js";
import { actionToken } from "../src/auth/browser-tokens.js";
import { tokenDigest } from "../src/auth/secrets.js";
import { createDemoCatalog } from "../src/catalog/demo-catalog.js";
import { createSavedPrograms, readSavedAction } from "../src/participant/saved-programs.js";
import { captureLogger, startTestServer, testConfig } from "./helpers.js";
import { attr, notices, submit, unescape } from "./saved-fixture.js";

const pl = data.ids.programLocations;
const DAY = 24 * 60 * 60 * 1000;
const CONFIRMED = new Date("2026-11-19T17:00:00.000Z");
const password = () => `fictional passphrase ${randomBytes(12).toString("hex")}`;
const nameOf = (id) => data.programs.find((program) => program.id === data.programLocations.find((p) => p.id === id).programId).name;

async function world(t, { failWrites = false } = {}) {
  const passwords = [password(), password()];
  const store = await createDemoParticipantStore(passwords);
  const state = { now: Date.parse("2026-12-03T12:00:00Z"), catalogNow: new Date("2026-11-24T19:00:00.000Z"), fail: failWrites, hidden: new Set() };
  const clock = () => new Date(state.now);
  const auth = createParticipantAuth(store, { clock, isDemo: true });
  const base = createDemoCatalog();
  const catalog = {
    ...base,
    now: () => new Date(+state.catalogNow),
    listPublished: async (options) => (await base.listPublished(options)).filter((listing) => !state.hidden.has(listing.programLocationId)),
    // The awaited profile lookup is where a change can land between the first session check and the write.
    getProfile: async (id, options) => {
      await state.duringLookup?.();
      return state.hidden.has(id) ? null : base.getProfile(id, options);
    },
  };
  const flaky = {
    ...store,
    saveProgram: async (change) => {
      if (state.fail) throw new Error("fictional write failure with secret detail");
      return store.saveProgram(change);
    },
  };
  const log = captureLogger();
  const config = testConfig();
  const savedPrograms = createSavedPrograms({ store: flaky, auth, catalog, cookies: participantCookies(config), logger: log.logger });
  const server = await startTestServer({ participantAuth: auth, savedPrograms, catalog, logger: log.logger });
  t.after(() => server.close());

  const request = (path, { cookie, body, headers } = {}) => fetch(new URL(path, server.baseUrl), {
    method: body ? "POST" : "GET", body: body ? new URLSearchParams(body) : undefined, redirect: "manual",
    headers: { ...headers, ...(cookie && { Cookie: cookie }) },
  });
  async function signIn(index = 0) {
    const page = await request(`/participant/sign-in/${DEMO_FACILITIES[index].id}`);
    const loginCookie = page.headers.getSetCookie()[0].split(";")[0];
    const csrf = attr(await page.text(), "csrf");
    const response = await request(`/participant/sign-in/${DEMO_FACILITIES[index].id}`, { cookie: loginCookie, body: { csrf, docNumber: DEMO_DOC_NUMBER, password: passwords[index] } });
    assert.equal(response.status, 303);
    return response.headers.getSetCookie().find((value) => /^steadroute-participant=[\w-]{43};/.test(value)).split(";")[0];
  }
  const tokenOf = (cookie) => cookie.split("=")[1];
  const ownerOf = (index) => `demo-participant-${index + 1}`;
  const saved = (index = 0) => store.listSavedPrograms(ownerOf(index)).map((entry) => entry.programLocationId);
  // Search all of Arizona with filters and a sort chosen, the way a person arrives at results.
  const search = async (cookie, extra = {}) => {
    const response = await request("/search", { cookie, body: { place: "", radius: "25", sort: "name", maxWeekly: "400", unknownCost: "1", applied: "", ...extra } });
    return { response, html: await response.text() };
  };
  return { request, signIn, tokenOf, saved, search, store, state, log, server, auth, ownerOf, passwords };
}

describe("saved program form fields", () => {
  it("reads exactly one action with its program", () => {
    assert.deepEqual(readSavedAction({ save: pl.canyon }), { action: "save", programLocationId: pl.canyon });
    assert.deepEqual(readSavedAction({ unsave: pl.canyon }), { action: "remove", programLocationId: pl.canyon });
    assert.equal(readSavedAction({ save: pl.canyon, unsave: pl.canyon }), null);
    assert.equal(readSavedAction({}), null);
    assert.equal(readSavedAction(undefined), null);
  });
});

describe("demo store saved programs", () => {
  it("changes a shortlist only for the live session of that account, and keeps one row per program", async () => {
    const store = await createDemoParticipantStore([password(), password()]);
    const live = { tokenHash: "a".repeat(64), accountId: "demo-participant-1", facilityId: DEMO_FACILITIES[0].id, createdAt: new Date(), lastActivityAt: new Date() };
    store.createSession(live, store.findAccount(store.findFacility(DEMO_FACILITIES[0].id).agency.id, DEMO_DOC_NUMBER).passwordHash);
    const change = (over = {}) => ({ tokenHash: live.tokenHash, accountId: "demo-participant-1", programLocationId: pl.canyon, now: new Date(), ...over });
    assert.deepEqual(store.saveProgram(change({ tokenHash: "b".repeat(64) })), { status: "session" });
    assert.deepEqual(store.saveProgram(change({ accountId: "demo-participant-2" })), { status: "session" });
    assert.deepEqual(store.removeSavedProgram(change({ tokenHash: "b".repeat(64) })), { status: "session" });
    assert.deepEqual(store.saveProgram(change()), { status: "saved" });
    assert.deepEqual(store.saveProgram(change()), { status: "exists" });
    assert.deepEqual(store.removeSavedProgram(change({ accountId: "demo-participant-2" })), { status: "session" });
    assert.equal(store.listSavedPrograms("demo-participant-1").length, 1);
    assert.deepEqual(store.listSavedPrograms("demo-participant-2"), []);
  });

  it("judges expiry and eligibility at the time of the change, with the sign-in and session rule", async () => {
    const store = await createDemoParticipantStore([password()]);
    const facility = store.findFacility(DEMO_FACILITIES[0].id);
    const account = store.findAccount(facility.agency.id, DEMO_DOC_NUMBER);
    const now = new Date("2026-12-03T12:00:00Z");
    const session = (over = {}) => ({ tokenHash: "c".repeat(64), accountId: account.id, facilityId: facility.id, createdAt: new Date(+now - 1000), lastActivityAt: new Date(+now - 1000), ...over });
    const open = (over) => { store.deleteSession("c".repeat(64)); assert.equal(store.createSession(session(over), account.passwordHash), true); };
    const save = (at = now) => store.saveProgram({ tokenHash: "c".repeat(64), accountId: account.id, programLocationId: pl.canyon, now: at });
    const remove = (at = now) => store.removeSavedProgram({ tokenHash: "c".repeat(64), accountId: account.id, programLocationId: pl.canyon, now: at });
    const rows = () => store.listSavedPrograms(account.id).length;

    open();
    assert.deepEqual(save(), { status: "saved" });
    // Idle limit (five minutes since the last activity) and absolute limit (two hours since sign-in), exactly at the boundary.
    assert.deepEqual(save(new Date(+now - 1000 + IDLE_MS)), { status: "session" });
    assert.deepEqual(remove(new Date(+now - 1000 + IDLE_MS)), { status: "session" });
    assert.deepEqual(remove(new Date(+now - 1000 + IDLE_MS - 1)), { status: "removed" });
    open({ createdAt: new Date(+now - ABSOLUTE_MS + 500), lastActivityAt: new Date(+now - 500) });
    assert.deepEqual(save(new Date(+now + 499)), { status: "saved" });
    assert.deepEqual(save(new Date(+now + 500)), { status: "session" });
    assert.deepEqual(remove(new Date(+now + 500)), { status: "session" });
    assert.equal(rows(), 1);
    // Account, facility, agency and current-facility eligibility, each restored afterwards.
    open();
    const before = { status: account.status, current: account.currentFacilityId };
    for (const [name, apply, undo] of [
      ["suspended account", () => { account.status = "SUSPENDED"; }, () => { account.status = before.status; }],
      ["closed account", () => { account.status = "CLOSED"; }, () => { account.status = before.status; }],
      ["not activated", () => { account.activatedAt = null; }, () => { account.activatedAt = new Date(); }],
      ["moved to another facility", () => { account.currentFacilityId = DEMO_FACILITIES[1].id; }, () => { account.currentFacilityId = before.current; }],
      ["inactive facility", () => { facility.status = "INACTIVE"; }, () => { facility.status = "ACTIVE"; }],
      ["inactive agency", () => { facility.agency.status = "INACTIVE"; }, () => { facility.agency.status = "ACTIVE"; }],
    ]) {
      apply();
      assert.deepEqual(remove(), { status: "session" }, name);
      assert.deepEqual(save(), { status: "session" }, name);
      assert.equal(rows(), 1, name);
      undo();
      assert.deepEqual(save(), { status: "exists" }, `${name} restored`);
    }
  });
});

describe("eligibility that changes after the first session check, during the catalog lookup", () => {
  const SESSION_ENDED = "Your session ended. Sign in again to save programs.";
  const changes = {
    "idle expiry": (w) => () => { w.state.now += IDLE_MS; },
    "absolute expiry": (w) => () => { w.state.now += ABSOLUTE_MS; },
    "account suspension": (w) => () => { w.account.status = "SUSPENDED"; },
    "account closed": (w) => () => { w.account.status = "CLOSED"; },
    "move to another facility": (w) => () => { w.account.currentFacilityId = DEMO_FACILITIES[1].id; },
    "facility made inactive": (w) => () => { w.facility.status = "INACTIVE"; },
    "agency made inactive": (w) => () => { w.facility.agency.status = "INACTIVE"; },
    "password reset or sign-out ending the session": (w) => () => { w.store.deleteSession(tokenDigest(w.token)); },
  };

  for (const [name, change] of Object.entries(changes)) {
    it(`writes nothing and shows no success when a save meets ${name}`, async (t) => {
      const w = await world(t);
      const cookie = await w.signIn();
      w.token = w.tokenOf(cookie);
      w.facility = w.store.findFacility(DEMO_FACILITIES[0].id);
      w.account = w.store.findAccount(w.facility.agency.id, DEMO_DOC_NUMBER);
      const form = submit((await w.search(cookie)).html, "save", pl.canyon);
      w.state.duringLookup = change(w);
      const response = await w.request(form.action, { cookie, body: form.fields });
      w.state.duringLookup = null;
      assert.equal(response.status, 401);
      const body = await response.text();
      assert.deepEqual(notices(body).map((n) => [n.role, n.text]), [["alert", SESSION_ENDED]]);
      assert.doesNotMatch(body, /It is in your saved programs|already in your saved programs|badge--saved|Remove from saved/);
      assert.match(body, /Sign in to save/);
      assert.deepEqual(w.saved(), []);
    });

    it(`keeps the row and shows no success when a removal meets ${name}`, async (t) => {
      const w = await world(t);
      const cookie = await w.signIn();
      w.token = w.tokenOf(cookie);
      w.facility = w.store.findFacility(DEMO_FACILITIES[0].id);
      w.account = w.store.findAccount(w.facility.agency.id, DEMO_DOC_NUMBER);
      const save = submit((await w.search(cookie)).html, "save", pl.canyon);
      assert.equal((await w.request(save.action, { cookie, body: save.fields })).status, 200);
      const remove = submit(await (await w.request("/participant", { cookie })).text(), "unsave", pl.canyon);
      w.state.duringLookup = change(w);
      const response = await w.request(remove.action, { cookie, body: remove.fields });
      w.state.duringLookup = null;
      assert.equal(response.status, 401);
      const body = await response.text();
      assert.doesNotMatch(body, /Removed .* from your saved programs|already removed/);
      assert.match(body, /Your session ended|Sign in/);
      assert.deepEqual(w.saved(), [pl.canyon]);
    });
  }
});

describe("participant saved programs", () => {
  it("offers sign-in, not saving, to a signed-out visitor and changes nothing without a session", async (t) => {
    const w = await world(t);
    const { html } = await w.search(null);
    assert.match(html, /Sign in to save<span class="visually-hidden">: Canyon Path Residence/);
    assert.match(html, /Your filters are not kept while you sign in/);
    assert.doesNotMatch(html, /name="save"/);
    assert.doesNotMatch(html, /Saved programs<span/);
    const profile = await (await w.request(`/programs/${pl.canyon}`)).text();
    assert.match(profile, /Sign in to save/);
    assert.doesNotMatch(profile, /name="save"/);

    for (const cookie of [null, `steadroute-participant=${randomBytes(32).toString("base64url")}`]) {
      const response = await w.request("/search", { cookie, body: { applied: "place=&radius=25&sort=name", intent: "saved", save: pl.canyon, csrf: "0".repeat(64) } });
      assert.equal(response.status, 401);
      const body = await response.text();
      assert.doesNotMatch(body, /Saved Canyon Path|It is in your saved programs/);
      assert.match(body, /Sign in/);
    }
    assert.deepEqual(w.saved(), []);
    assert.equal((await w.request("/participant/saved", { body: { csrf: "0".repeat(64), unsave: pl.canyon } })).status, 401);
    // There is no page at the removal address, only the form post.
    assert.equal((await w.request("/participant/saved")).status, 403);
  });

  it("saves from results with an explicit signed-in action and keeps filters, sort and comparison", async (t) => {
    const w = await world(t);
    const cookie = await w.signIn();
    const { html } = await w.search(cookie);
    assert.match(html, /Saved programs<span class="saved-count" aria-hidden="true">0<\/span><span class="visually-hidden">: 0<\/span>/);
    // Choose a comparison first, then save another program from the page that carries it.
    const toggle = submit(html, "toggle", pl.riverbend);
    const compared = await (await w.request(toggle.action, { cookie, body: toggle.fields })).text();
    assert.match(compared, /1 of 3 programs selected/);

    const form = submit(compared, "save", pl.canyon);
    assert.equal(form.fields.intent, "saved");
    assert.equal(form.fields.comparison, pl.riverbend);
    assert.match(form.fields.csrf, /^[a-f0-9]{64}$/);
    assert.equal(form.action, "/search");
    assert.equal(form.fragment, `save-${pl.canyon}`);
    const applied = form.fields.applied;
    assert.match(applied, /sort=name/);
    assert.match(applied, /maxWeekly=400/);

    const response = await w.request(form.action, { cookie, body: form.fields });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const after = await response.text();
    assert.deepEqual(w.saved(), [pl.canyon]);
    assert.deepEqual(notices(after).filter((n) => /Saved/.test(n.text)), [{ role: "status", text: "Saved Canyon Path Residence. It is in your saved programs." }]);
    assert.match(after, /<p class="badge badge--saved">Saved<\/p>/);
    assert.match(after, /Remove from saved programs: Canyon Path Residence/);
    assert.match(after, /Saved programs<span class="saved-count" aria-hidden="true">1<\/span>/);
    // Filters, sort and the comparison selection came back unchanged.
    assert.equal(attr(after, "applied"), applied);
    assert.match(after, /1 of 3 programs selected/);
    assert.equal(submit(after, "unsave", pl.canyon).fields.comparison, pl.riverbend);
    assert.match(after, /Sort: Program name/);
    // No criteria in any address.
    assert.deepEqual([...after.matchAll(/(?:href|action|src)="([^"]*\?[^"]*)"/g)].map((m) => m[1]), []);
  });

  it("saves and removes from a program page and keeps the search and comparison it was opened from", async (t) => {
    const w = await world(t);
    const cookie = await w.signIn();
    const { html } = await w.search(cookie);
    const view = [...html.matchAll(/<form class="result-card__actions" action="([^"]+)" method="post">([\s\S]*?)<\/form>/g)].find((m) => m[1].endsWith(pl.canyon));
    const fields = { applied: unescape(/name="applied" value="([^"]*)"/.exec(view[2])[1]), comparison: pl.riverbend };
    const opened = await (await w.request(`/programs/${pl.canyon}`, { cookie, body: fields })).text();
    const save = submit(opened, "save", pl.canyon);
    assert.equal(save.action, `/programs/${pl.canyon}`);
    assert.equal(save.fields.applied, fields.applied);
    assert.equal(save.fields.comparison, pl.riverbend);
    const saved = await w.request(save.action, { cookie, body: save.fields });
    assert.equal(saved.status, 200);
    const body = await saved.text();
    assert.deepEqual(w.saved(), [pl.canyon]);
    assert.match(body, /role="status"[^>]*>Saved Canyon Path Residence/);
    assert.match(body, /Remove from saved programs: Canyon Path Residence/);
    // Back to results still returns the same search and comparison.
    const back = submit(body, "intent", "back");
    assert.equal(back.fields.applied, fields.applied);
    assert.equal(back.fields.comparison, pl.riverbend);
    const results = await (await w.request(back.action, { cookie, body: back.fields })).text();
    assert.match(results, /<p class="badge badge--saved">Saved<\/p>/);

    // Opened from the comparison page, the profile keeps its way back to the comparison.
    const fromCompare = await (await w.request(`/programs/${pl.canyon}`, { cookie, body: { ...fields, from: "compare", comparison: `${pl.riverbend},${pl.canyon}` } })).text();
    const remove = submit(fromCompare, "unsave", pl.canyon);
    assert.equal(remove.fields.from, "compare");
    const removed = await (await w.request(remove.action, { cookie, body: remove.fields })).text();
    assert.deepEqual(w.saved(), []);
    assert.match(removed, /Removed Canyon Path Residence from your saved programs/);
    assert.match(removed, /Back to comparison/);
  });

  it("lists the shortlist in My workspace, reopens a program, removes it, and keeps it across sign-out and sign-in", async (t) => {
    const w = await world(t);
    const cookie = await w.signIn();
    let workspace = await (await w.request("/participant", { cookie })).text();
    assert.match(workspace, /<h2 id="saved-programs" tabindex="-1">Saved programs<\/h2>/);
    assert.match(workspace, /You haven't saved any programs yet/);
    assert.match(workspace, /Fictional demo account\. Saved programs are kept in memory and reset when the server restarts\./);

    for (const id of [pl.canyon, pl.riverbend]) {
      const { html } = await w.search(cookie);
      const form = submit(html, "save", id);
      assert.equal((await w.request(form.action, { cookie, body: form.fields })).status, 200);
      w.state.now += 1000;
    }
    workspace = await (await w.request("/participant", { cookie })).text();
    assert.match(workspace, /2 saved programs, newest first/);
    const titles = [...workspace.matchAll(/class="saved-list__title"><a href="\/programs\/([^"]+)">([^<]+)</g)].map((m) => [m[1], m[2]]);
    assert.deepEqual(titles, [[pl.riverbend, nameOf(pl.riverbend)], [pl.canyon, nameOf(pl.canyon)]]);
    assert.match(workspace, /Available for research\. This provider does not receive inquiries or applications through SteadRoute\./);
    assert.match(workspace, /Saved Dec 3, 2026/);
    // The signed-in participant can reopen the listing, and the page offers removal.
    assert.equal((await w.request(`/programs/${pl.canyon}`, { cookie })).status, 200);

    // Sign out and sign back in: the shortlist is still there.
    const signOut = await w.request("/participant/sign-out", { cookie, body: { csrf: actionToken("sign-out", w.tokenOf(cookie)) } });
    assert.equal(signOut.status, 303);
    assert.equal((await w.request("/participant", { cookie })).status, 401);
    const again = await w.signIn();
    workspace = await (await w.request("/participant", { cookie: again })).text();
    assert.match(workspace, /2 saved programs/);
    assert.match(workspace, new RegExp(nameOf(pl.canyon)));

    const remove = submit(workspace, "unsave", pl.canyon);
    assert.equal(remove.action, "/participant/saved");
    const removed = await w.request(remove.action, { cookie: again, body: remove.fields });
    assert.equal(removed.status, 200);
    const afterRemoval = await removed.text();
    assert.deepEqual(w.saved(), [pl.riverbend]);
    assert.deepEqual(notices(afterRemoval), [{ role: "status", text: `Removed ${nameOf(pl.canyon)} from your saved programs.` }]);
    assert.match(afterRemoval, /1 saved program, newest first/);
    // Removal is repeat-safe, and a stale page cannot claim a removal it did not make.
    const repeat = await w.request(remove.action, { cookie: again, body: remove.fields });
    assert.equal(repeat.status, 200);
    assert.deepEqual(notices(await repeat.text()), [{ role: "status", text: "That program was already removed from your saved programs." }]);
    assert.deepEqual(w.saved(), [pl.riverbend]);
  });

  it("creates one row for repeated and simultaneous saves and never reports a stale page's repeat as new", async (t) => {
    const w = await world(t);
    const cookie = await w.signIn();
    const { html } = await w.search(cookie);
    const form = submit(html, "save", pl.canyon);
    const responses = await Promise.all(Array.from({ length: 8 }, () => w.request(form.action, { cookie, body: form.fields })));
    assert.ok(responses.every((response) => response.status === 200));
    assert.deepEqual(w.saved(), [pl.canyon]);
    const messages = (await Promise.all(responses.map((response) => response.text()))).flatMap((body) => notices(body).map((n) => n.text));
    assert.equal(messages.filter((text) => text.startsWith("Saved ")).length, 1);
    assert.equal(messages.filter((text) => text.endsWith("was already in your saved programs.")).length, 7);
    // The page that still showed Save is a stale view: the repeat reports what is true.
    const stale = await (await w.request(form.action, { cookie, body: form.fields })).text();
    assert.deepEqual(notices(stale).map((n) => n.text), [`${nameOf(pl.canyon)} was already in your saved programs.`]);
    assert.equal(w.saved().length, 1);
  });

  it("rejects missing, wrong and borrowed form tokens, forged program IDs and malformed bodies without changing anything", async (t) => {
    const w = await world(t);
    const cookie = await w.signIn();
    const other = await w.signIn(1);
    const { html } = await w.search(cookie);
    const form = submit(html, "save", pl.canyon);
    const post = (fields, as = cookie) => w.request("/search", { cookie: as, body: fields });

    const { csrf: _unused, ...withoutToken } = form.fields;
    for (const fields of [withoutToken, { ...form.fields, csrf: "f".repeat(64) }, { ...form.fields, csrf: "" }, { ...form.fields, save: pl.riverbend }]) {
      const response = await post(fields);
      assert.equal(response.status, 403);
      const body = await response.text();
      assert.deepEqual(notices(body).map((n) => n.role), ["alert"]);
      assert.doesNotMatch(body, /Saved Canyon|Saved Riverbend|It is in your saved programs/);
    }
    // A token from another participant's session does not work for this one.
    const otherHtml = (await w.search(other)).html;
    assert.equal((await post(submit(otherHtml, "save", pl.canyon).fields)).status, 403);
    // Neither action, or both, is not a request.
    assert.equal((await post({ ...withoutToken, save: undefined, unsave: undefined })).status, 403);
    assert.equal((await post({ ...form.fields, unsave: pl.canyon })).status, 403);
    assert.deepEqual(w.saved(), []);
    assert.deepEqual(w.saved(1), []);

    // With the participant's own valid token (computed from the session), IDs that are not a visible program fail.
    const token = (action, id) => actionToken(`saved:${action}:${id}`, w.tokenOf(cookie));
    for (const id of ["not-a-program", "../../etc/passwd", "00000000-0000-4000-8000-000000000999", pl.canyon.toUpperCase()]) {
      const response = await post({ ...form.fields, save: id, csrf: token("save", id) });
      assert.equal(response.status, 404, id);
      assert.deepEqual(notices(await response.text()).map((n) => n.role), ["alert"]);
    }
    assert.deepEqual(w.saved(), []);
    // The program page saves only its own program.
    const profile = submit(await (await w.request(`/programs/${pl.canyon}`, { cookie })).text(), "save", pl.canyon);
    const mismatched = await w.request(`/programs/${pl.riverbend}`, { cookie, body: { ...profile.fields, save: pl.canyon } });
    assert.equal(mismatched.status, 403);
    assert.deepEqual(w.saved(), []);
  });

  it("keeps each participant's shortlist private, including across agencies", async (t) => {
    const w = await world(t);
    const first = await w.signIn(0);
    const second = await w.signIn(1);
    const { html } = await w.search(first);
    const save = submit(html, "save", pl.canyon);
    await w.request(save.action, { cookie: first, body: save.fields });
    assert.deepEqual(w.saved(0), [pl.canyon]);

    const otherWorkspace = await (await w.request("/participant", { cookie: second })).text();
    assert.match(otherWorkspace, /You haven't saved any programs yet/);
    assert.doesNotMatch(otherWorkspace, new RegExp(nameOf(pl.canyon)));
    const otherResults = (await w.search(second)).html;
    assert.doesNotMatch(otherResults, /badge--saved/);
    assert.match(otherResults, /Save program: Canyon Path Residence/);

    // The other participant cannot remove it: not with their own token, and not with the owner's.
    const remove = submit(await (await w.request("/participant", { cookie: first })).text(), "unsave", pl.canyon);
    const own = await w.request("/participant/saved", { cookie: second, body: { csrf: actionToken(`saved:remove:${pl.canyon}`, w.tokenOf(second)), unsave: pl.canyon } });
    assert.deepEqual(notices(await own.text()).map((n) => n.text), ["That program was already removed from your saved programs."]);
    assert.equal((await w.request("/participant/saved", { cookie: second, body: remove.fields })).status, 403);
    assert.deepEqual(w.saved(0), [pl.canyon]);
    assert.deepEqual(w.saved(1), []);
    // The same DOC number at the other agency is a different account with a different shortlist.
    assert.notEqual(w.ownerOf(0), w.ownerOf(1));
  });

  it("ends saving when the session is expired, revoked or signed out, and shows nothing as saved", async (t) => {
    const w = await world(t);
    const cookie = await w.signIn();
    const { html } = await w.search(cookie);
    const form = submit(html, "save", pl.canyon);

    // Signed out: the replayed form and cookie change nothing.
    const signedOut = await w.signIn();
    await w.request("/participant/sign-out", { cookie: signedOut, body: { csrf: actionToken("sign-out", w.tokenOf(signedOut)) } });
    const replay = await w.request("/search", { cookie: signedOut, body: { ...form.fields, csrf: actionToken(`saved:save:${pl.canyon}`, w.tokenOf(signedOut)) } });
    assert.equal(replay.status, 401);
    assert.match(await replay.text(), /Your session ended\. Sign in again to save programs\./);

    // Idle expiry.
    w.state.now += IDLE_MS + 1000;
    const expired = await w.request("/search", { cookie, body: form.fields });
    assert.equal(expired.status, 401);
    const body = await expired.text();
    assert.match(body, /Your session ended/);
    assert.doesNotMatch(body, /It is in your saved programs|badge--saved/);
    assert.equal((await w.request("/participant/saved", { cookie, body: { csrf: actionToken(`saved:remove:${pl.canyon}`, w.tokenOf(cookie)), unsave: pl.canyon } })).status, 401);
    assert.deepEqual(w.saved(), []);
    // The browse pages treat the expired session as signed out.
    assert.match((await w.search(cookie)).html, /Sign in to save/);
  });

  it("does not let a professional, staff or provider session, or a spoofed role, read or change a shortlist", async (t) => {
    const w = await world(t);
    const cookie = await w.signIn();
    const { html } = await w.search(cookie);
    const form = submit(html, "save", pl.canyon);
    await w.request(form.action, { cookie, body: form.fields });
    const headers = { "x-role": "participant", "x-account-id": w.ownerOf(0), "x-forwarded-user": w.ownerOf(0) };
    const professionalCookies = ["demo-doc-steadroute-professional", "steadroute-professional", "demo-enroll-steadroute-professional"].map((name) => `${name}=${randomBytes(32).toString("base64url")}`).join("; ");
    const attempts = [
      w.request("/search", { cookie: professionalCookies, headers, body: { ...form.fields, intent: "saved", unsave: pl.canyon, save: undefined, csrf: actionToken(`saved:remove:${pl.canyon}`, randomBytes(32).toString("base64url")) } }),
      w.request(`/programs/${pl.canyon}`, { cookie: professionalCookies, headers, body: { ...form.fields, intent: "saved" } }),
      w.request("/participant/saved", { cookie: professionalCookies, headers, body: { csrf: "0".repeat(64), unsave: pl.canyon } }),
    ];
    for (const response of await Promise.all(attempts)) assert.ok([401, 403].includes(response.status), String(response.status));
    const workspace = await w.request(`/participant?account=${w.ownerOf(0)}`, { cookie: professionalCookies, headers });
    assert.equal(workspace.status, 200);
    const text = await workspace.text();
    assert.doesNotMatch(text, new RegExp(nameOf(pl.canyon)));
    assert.deepEqual(w.saved(), [pl.canyon]);
  });

  it("preserves the reference when a listing expires or is unpublished, hides its content, and reopens it when it is current again", async (t) => {
    const w = await world(t);
    const cookie = await w.signIn();
    for (const id of [pl.canyon, pl.riverbend]) {
      const { html } = await w.search(cookie);
      const form = submit(html, "save", id);
      await w.request(form.action, { cookie, body: form.fields });
      w.state.now += 1000;
    }
    const canyon = data.listingVersions.find((v) => v.programLocationId === pl.canyon && v.status === "PUBLISHED");
    const location = data.locations.find((l) => l.id === data.programLocations.find((p) => p.id === pl.canyon).locationId);
    const organization = data.organizations.find((o) => o.id === data.programs.find((p) => p.id === data.programLocations.find((x) => x.id === pl.canyon).programId).organizationId);

    // Unpublished: the entry stays, as a minimal unavailable entry.
    w.state.hidden.add(pl.canyon);
    let workspace = await (await w.request("/participant", { cookie })).text();
    assert.match(workspace, /2 saved programs/);
    assert.match(workspace, /Saved program no longer available/);
    assert.match(workspace, /Remove unavailable saved program 2, saved Dec 3, 2026/);
    const unavailable = workspace.split('<li class="saved-list__item">').find((entry) => entry.includes("no longer available"));
    for (const hidden of [nameOf(pl.canyon), location.city, organization.publicName, organization.legalName, canyon.summary, "Reviewed research listing", "/programs/"]) {
      assert.ok(!unavailable.includes(hidden), `unavailable entry does not expose ${hidden}`);
    }
    assert.ok(!workspace.includes(nameOf(pl.canyon)) && !workspace.includes(canyon.summary));
    assert.equal(/<h3 class="saved-list__title">([^<]*)<\/h3>/.exec(unavailable)[1], "Saved program no longer available");
    // The still-published program is unaffected.
    assert.match(workspace, new RegExp(nameOf(pl.riverbend)));
    // The count in the header still counts the reference.
    assert.match((await w.search(cookie)).html, /Saved programs<span class="saved-count" aria-hidden="true">2<\/span>/);
    // It cannot be saved again, and a hidden listing's page stays unavailable.
    assert.equal((await w.request(`/programs/${pl.canyon}`, { cookie })).status, 404);
    // Removing the unavailable entry works.
    const remove = submit(workspace, "unsave", pl.canyon);
    const removed = await w.request(remove.action, { cookie, body: remove.fields });
    assert.equal(removed.status, 200);
    assert.deepEqual(notices(await removed.text()).map((n) => n.text), ["Removed the program from your saved programs."]);
    assert.deepEqual(w.saved(), [pl.riverbend]);

    // Freshness expiry (day 60 after the last confirmation) hides the same way, then a fresh listing reopens normally.
    w.state.hidden.clear();
    const save = submit((await w.search(cookie)).html, "save", pl.canyon);
    assert.equal((await w.request(save.action, { cookie, body: save.fields })).status, 200);
    w.state.catalogNow = new Date(+CONFIRMED + 60 * DAY);
    workspace = await (await w.request("/participant", { cookie })).text();
    assert.match(workspace, /Saved program no longer available/);
    assert.ok(!workspace.includes(nameOf(pl.canyon)));
    assert.equal((await w.request("/search", { cookie, body: { ...save.fields, csrf: actionToken(`saved:save:${pl.riverbend}`, w.tokenOf(cookie)), save: pl.riverbend } })).status, 404, "an expired listing cannot be saved");
    w.state.catalogNow = new Date(+CONFIRMED + 59 * DAY);
    workspace = await (await w.request("/participant", { cookie })).text();
    assert.match(workspace, new RegExp(`<a href="/programs/${pl.canyon}">${nameOf(pl.canyon)}</a>`));
    assert.doesNotMatch(workspace, /no longer available/);
  });

  it("never reports success for a failed write", async (t) => {
    const w = await world(t, { failWrites: true });
    const cookie = await w.signIn();
    const { html } = await w.search(cookie);
    const form = submit(html, "save", pl.canyon);
    const response = await w.request(form.action, { cookie, body: form.fields });
    assert.equal(response.status, 503);
    const body = await response.text();
    assert.deepEqual(notices(body).map((n) => n.role), ["alert"]);
    assert.match(body, /We couldn(?:'|&#39;)t confirm that change/);
    assert.doesNotMatch(body, /Saved Canyon|It is in your saved programs|badge--saved|Remove from saved/);
    assert.match(body, /Save program: Canyon Path Residence/);
    assert.deepEqual(w.saved(), []);
    // The error is logged by name and code only, never its message.
    const logged = JSON.stringify(w.log.entries());
    assert.match(logged, /Saved programs request failed/);
    assert.doesNotMatch(logged, /secret detail/);
    // The same failure from a program page.
    const profile = submit(await (await w.request(`/programs/${pl.canyon}`, { cookie })).text(), "save", pl.canyon);
    const failed = await w.request(profile.action, { cookie, body: profile.fields });
    assert.equal(failed.status, 503);
    assert.doesNotMatch(await failed.text(), /Remove from saved|badge--saved/);
    // Recovery: once writes work, the same form saves.
    w.state.fail = false;
    assert.equal((await w.request(form.action, { cookie, body: form.fields })).status, 200);
    assert.deepEqual(w.saved(), [pl.canyon]);
  });

  it("stores references only and keeps search criteria out of URLs, logs and the shortlist", async (t) => {
    const w = await world(t);
    const cookie = await w.signIn();
    const { html } = await w.search(cookie, { place: "86442", radius: "10", maxWeekly: "250", household: "1" });
    const form = submit(html, "save", pl.canyon);
    assert.match(form.fields.applied, /86442/);
    await w.request(form.action, { cookie, body: form.fields });
    const entries = w.store.listSavedPrograms(w.ownerOf(0));
    assert.deepEqual(entries.map((entry) => Object.keys(entry).sort()), [["programLocationId", "savedAt"]]);
    assert.equal(+entries[0].savedAt, w.state.now);
    const workspace = await (await w.request("/participant", { cookie })).text();
    assert.doesNotMatch(workspace, /86442|maxWeekly|Applied search/);
    const logs = JSON.stringify(w.log.entries());
    assert.doesNotMatch(logs, /86442|maxWeekly|radius|applied|csrf/);
    for (const entry of w.log.entries().filter((line) => line.message === "request")) assert.ok(!entry.path.includes("?"), entry.path);
    // Saving grants nothing: the profile still reports the same unavailable channels.
    const profile = await (await w.request(`/programs/${pl.canyon}`, { cookie })).text();
    assert.match(profile, /Saving keeps only a reference to this program/);
  });
});
