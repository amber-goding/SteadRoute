// Saved programs on the database store, through Prisma and the real migrations, on PGlite (PostgreSQL compiled to
// WebAssembly, in process, one connection). Not a real PostgreSQL server or Neon: simultaneous requests are
// serialized by this engine, so the unique pair and the conflict-ignoring insert are what is verified, not
// multi-connection races. Fictional seed fixtures only.
import { randomBytes } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { describe, it, before, after } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PrismaPGlite } from "pglite-prisma-adapter";
import { PrismaClient } from "../src/generated/prisma/client.ts";
import * as data from "../prisma/seed-data.js";
import { applyFixtures } from "../prisma/seed-apply.js";
import { createDatabaseParticipantStore } from "../src/auth/database-store.js";
import { ABSOLUTE_MS, IDLE_MS, createParticipantAuth } from "../src/auth/participant-auth.js";
import { participantCookies } from "../src/auth/participant-cookies.js";
import { actionToken } from "../src/auth/browser-tokens.js";
import { hashParticipantPassword, tokenDigest } from "../src/auth/secrets.js";
import { createDatabaseCatalog } from "../src/catalog/database-catalog.js";
import { createSavedPrograms } from "../src/participant/saved-programs.js";
import { startTestServer, testConfig } from "./helpers.js";
import { attr, notices, submit } from "./saved-fixture.js";

const { ids } = data;
const pl = ids.programLocations;
const DAY = 24 * 60 * 60 * 1000;
const CONFIRMED = new Date("2026-11-19T17:00:00.000Z");
const A = { id: ids.accounts.participantA, doc: "000417A", facility: ids.facilities.saguaro };
const B = { id: ids.accounts.participantB, doc: "0090215", facility: ids.facilities.mesquite };
const password = () => `fictional passphrase ${randomBytes(12).toString("hex")}`;

describe("participant saved programs on the database store (PGlite)", () => {
  let engine;
  let db;
  const passwords = { [A.id]: password(), [B.id]: password() };
  const state = { now: Date.parse("2026-12-03T12:00:00Z"), catalogNow: new Date("2026-11-24T19:00:00.000Z") };
  const clock = () => new Date(state.now);

  before(async () => {
    engine = await PGlite.create();
    db = new PrismaClient({ adapter: new PrismaPGlite(engine) });
    const root = new URL("../prisma/migrations/", import.meta.url);
    for (const name of (await readdir(root)).filter((n) => /^\d{14}_/.test(n)).sort()) {
      await engine.exec(await readFile(new URL(`${name}/migration.sql`, root), "utf8"));
    }
    await db.$transaction((tx) => applyFixtures(tx, data), { timeout: 30000 });
    for (const who of [A, B]) {
      await db.participantCredential.create({ data: { accountId: who.id, passwordHash: await hashParticipantPassword(passwords[who.id]) } });
    }
  });
  after(async () => {
    await db?.$disconnect();
    await engine?.close();
  });

  const newStore = () => createDatabaseParticipantStore(async () => db);
  const rows = (accountId) => db.participantSavedProgram.findMany({ where: { accountId }, orderBy: { savedAt: "desc" } });
  async function sessionFor(who, store = newStore()) {
    const auth = createParticipantAuth(store, { clock });
    const facility = await auth.findFacility(who.facility);
    const result = await auth.signIn({ facility, docNumber: who.doc, password: passwords[who.id], ip: `test-${randomBytes(6).toString("hex")}` });
    assert.equal(result.status, "ok");
    return { token: result.token, tokenHash: tokenDigest(result.token), auth };
  }
  const change = (who, session, programLocationId) => ({ tokenHash: session.tokenHash, accountId: who.id, programLocationId, now: clock() });

  it("keeps one row per participant and program-location, only for participant accounts and real programs", async () => {
    const saved = { accountId: A.id, programLocationId: pl.canyon, savedAt: clock() };
    await db.participantSavedProgram.create({ data: saved });
    await assert.rejects(db.participantSavedProgram.create({ data: saved }), (error) => error.code === "P2002");
    await assert.rejects(db.participantSavedProgram.create({ data: { ...saved, programLocationId: "00000000-0000-4000-8000-000000000999" } }), (error) => error.code === "P2003");
    await assert.rejects(db.participantSavedProgram.create({ data: { ...saved, accountId: ids.accounts.coiiiSaguaro } }), /requires a participant account/);
    await assert.rejects(db.participantSavedProgram.create({ data: { accountId: B.id, programLocationId: pl.canyon } }), /saved_at|savedAt/i);
    // The same program for a different participant is a separate row.
    await db.participantSavedProgram.create({ data: { ...saved, accountId: B.id } });
    assert.equal(await db.participantSavedProgram.count({ where: { programLocationId: pl.canyon } }), 2);
    await db.participantSavedProgram.deleteMany({});
    // The row holds a reference and a time only.
    const columns = (await engine.query("select column_name from information_schema.columns where table_name = 'participant_saved_programs' order by column_name")).rows.map((r) => r.column_name);
    assert.deepEqual(columns, ["account_id", "created_at", "id", "program_location_id", "saved_at"]);
  });

  it("saves once, removes safely, orders newest first and isolates participants", async () => {
    const store = newStore();
    const first = await sessionFor(A, store);
    const second = await sessionFor(B, store);
    assert.deepEqual(await store.saveProgram(change(A, first, pl.canyon)), { status: "saved" });
    state.now += 1000;
    assert.deepEqual(await store.saveProgram(change(A, first, pl.riverbend)), { status: "saved" });
    assert.deepEqual(await store.saveProgram(change(A, first, pl.canyon)), { status: "exists" });
    assert.deepEqual((await store.listSavedPrograms(A.id)).map((e) => e.programLocationId), [pl.riverbend, pl.canyon]);
    assert.deepEqual(await store.listSavedPrograms(B.id), []);
    // Another participant's session cannot act on this account, and their own removal finds nothing.
    assert.deepEqual(await store.removeSavedProgram(change(A, second, pl.canyon)), { status: "session" });
    assert.deepEqual(await store.removeSavedProgram(change(B, second, pl.canyon)), { status: "absent" });
    assert.equal((await rows(A.id)).length, 2);
    assert.deepEqual(await store.removeSavedProgram(change(A, first, pl.canyon)), { status: "removed" });
    assert.deepEqual(await store.removeSavedProgram(change(A, first, pl.canyon)), { status: "absent" });
    assert.deepEqual((await store.listSavedPrograms(A.id)).map((e) => e.programLocationId), [pl.riverbend]);
    await db.participantSavedProgram.deleteMany({});
  });

  it("creates one row for simultaneous saves and ties changes to a live session", async () => {
    const store = newStore();
    const session = await sessionFor(A, store);
    const results = await Promise.all(Array.from({ length: 8 }, () => store.saveProgram(change(A, session, pl.desert))));
    assert.equal(results.filter((r) => r.status === "saved").length, 1);
    assert.equal(results.filter((r) => r.status === "exists").length, 7);
    assert.equal((await rows(A.id)).length, 1);
    // A program that was removed between the visibility check and the write is reported, not raised.
    assert.deepEqual(await store.saveProgram(change(A, session, "00000000-0000-4000-8000-000000000999")), { status: "unavailable" });
    // A session that ended (sign-out, password reset or expiry cleanup) changes nothing.
    await store.deleteSession(session.tokenHash);
    assert.deepEqual(await store.saveProgram(change(A, session, pl.canyon)), { status: "session" });
    assert.deepEqual(await store.removeSavedProgram(change(A, session, pl.desert)), { status: "session" });
    assert.deepEqual((await rows(A.id)).map((r) => r.programLocationId), [pl.desert]);
    // A made-up token never matches a session.
    assert.deepEqual(await store.saveProgram({ ...change(A, session, pl.canyon), tokenHash: tokenDigest("invented") }), { status: "session" });
    await db.participantSavedProgram.deleteMany({});
  });

  it("judges expiry and eligibility inside the change, under locks, for save and removal alike", async () => {
    const store = newStore();
    const attempt = async (name, apply, undo, { expectSaved = false } = {}) => {
      const session = await sessionFor(A, store);
      await store.saveProgram(change(A, session, pl.desert));
      try {
        await apply(session);
        assert.deepEqual(await store.saveProgram(change(A, session, pl.canyon)), { status: "session" }, `${name}: save`);
        assert.deepEqual(await store.removeSavedProgram(change(A, session, pl.desert)), { status: "session" }, `${name}: removal`);
        assert.deepEqual((await rows(A.id)).map((r) => r.programLocationId), [pl.desert], `${name}: rows unchanged`);
      } finally {
        await undo();
        await db.participantSavedProgram.deleteMany({});
        await store.deleteSession(session.tokenHash);
      }
    };
    await attempt("suspended account", () => db.account.update({ where: { id: A.id }, data: { status: "SUSPENDED" } }), () => db.account.update({ where: { id: A.id }, data: { status: "ACTIVE" } }));
    await attempt("closed account", () => db.account.update({ where: { id: A.id }, data: { status: "CLOSED", closedAt: new Date(state.now) } }), () => db.account.update({ where: { id: A.id }, data: { status: "ACTIVE", closedAt: null } }));
    await attempt("moved to another facility", () => db.participantProfile.update({ where: { accountId: A.id }, data: { currentFacilityId: B.facility } }), () => db.participantProfile.update({ where: { accountId: A.id }, data: { currentFacilityId: A.facility } }));
    await attempt("inactive facility", () => db.facility.update({ where: { id: A.facility }, data: { status: "INACTIVE" } }), () => db.facility.update({ where: { id: A.facility }, data: { status: "ACTIVE" } }));
    await attempt("inactive agency", () => db.agency.update({ where: { id: ids.agency }, data: { status: "INACTIVE" } }), () => db.agency.update({ where: { id: ids.agency }, data: { status: "ACTIVE" } }));
    // Time is judged at the change: exactly at the idle and absolute limits the change is refused, one tick before it is not.
    const session = await sessionFor(A, store);
    const created = state.now;
    assert.deepEqual(await store.saveProgram({ ...change(A, session, pl.canyon), now: new Date(created + IDLE_MS - 1) }), { status: "saved" });
    assert.deepEqual(await store.removeSavedProgram({ ...change(A, session, pl.canyon), now: new Date(created + IDLE_MS) }), { status: "session" });
    assert.deepEqual(await store.saveProgram({ ...change(A, session, pl.riverbend), now: new Date(created + IDLE_MS) }), { status: "session" });
    await db.participantSession.update({ where: { tokenHash: session.tokenHash }, data: { lastActivityAt: new Date(created + ABSOLUTE_MS - 500) } });
    assert.deepEqual(await store.saveProgram({ ...change(A, session, pl.riverbend), now: new Date(created + ABSOLUTE_MS - 1) }), { status: "saved" });
    assert.deepEqual(await store.removeSavedProgram({ ...change(A, session, pl.riverbend), now: new Date(created + ABSOLUTE_MS) }), { status: "session" });
    assert.deepEqual((await rows(A.id)).map((r) => r.programLocationId).sort(), [pl.canyon, pl.riverbend].sort());
    await store.deleteSession(session.tokenHash);
    await db.participantSavedProgram.deleteMany({});
  });

  it("refuses an HTTP save or removal whose eligibility is lost during the awaited catalog lookup", async (t) => {
    const config = testConfig();
    const base = createDatabaseCatalog(async () => db, { clock: () => new Date("2026-11-24T19:00:00.000Z") });
    const hook = { run: null };
    const catalog = { ...base, getProfile: async (...args) => { await hook.run?.(); return base.getProfile(...args); } };
    const store = newStore();
    const auth = createParticipantAuth(store, { clock });
    const server = await startTestServer({ participantAuth: auth, savedPrograms: createSavedPrograms({ store, auth, catalog, cookies: participantCookies(config) }), catalog });
    t.after(() => server.close());
    const request = (path, { cookie, body } = {}) => fetch(new URL(path, server.baseUrl), {
      method: body ? "POST" : "GET", body: body ? new URLSearchParams(body) : undefined, redirect: "manual", headers: cookie ? { Cookie: cookie } : {},
    });
    async function signIn() {
      state.now += 16 * 60_000; // a new sign-in attempt window, so the per-account limit never interferes
      const page = await request(`/participant/sign-in/${A.facility}`);
      const loginCookie = page.headers.getSetCookie()[0].split(";")[0];
      const response = await request(`/participant/sign-in/${A.facility}`, { cookie: loginCookie, body: { csrf: attr(await page.text(), "csrf"), docNumber: A.doc, password: passwords[A.id] } });
      assert.equal(response.status, 303);
      return response.headers.getSetCookie().find((value) => /^steadroute-participant=[\w-]{43};/.test(value)).split(";")[0];
    }
    const search = async (cookie) => (await request("/search", { cookie, body: { place: "", radius: "25", sort: "name", applied: "" } })).text();
    const scenarios = [
      ["idle expiry", () => { state.now += IDLE_MS; }, () => {}],
      ["absolute expiry", () => { state.now += ABSOLUTE_MS; }, () => {}],
      ["account suspension", () => db.account.update({ where: { id: A.id }, data: { status: "SUSPENDED" } }), () => db.account.update({ where: { id: A.id }, data: { status: "ACTIVE" } })],
      ["move to another facility", () => db.participantProfile.update({ where: { accountId: A.id }, data: { currentFacilityId: B.facility } }), () => db.participantProfile.update({ where: { accountId: A.id }, data: { currentFacilityId: A.facility } })],
      ["facility made inactive", () => db.facility.update({ where: { id: A.facility }, data: { status: "INACTIVE" } }), () => db.facility.update({ where: { id: A.facility }, data: { status: "ACTIVE" } })],
      ["session ended by sign-out or password reset", (tokenHash) => db.participantSession.deleteMany({ where: { tokenHash } }), () => {}],
    ];
    for (const [name, apply, undo] of scenarios) {
      const cookie = await signIn();
      const tokenHash = tokenDigest(cookie.split("=")[1]);
      try {
        const save = submit(await search(cookie), "save", pl.canyon);
        hook.run = () => apply(tokenHash);
        const saved = await request(save.action, { cookie, body: save.fields });
        hook.run = null;
        assert.equal(saved.status, 401, `${name}: save`);
        const savedBody = await saved.text();
        assert.deepEqual(notices(savedBody).map((n) => [n.role, n.text]), [["alert", "Your session ended. Sign in again to save programs."]], name);
        assert.doesNotMatch(savedBody, /It is in your saved programs|badge--saved|Remove from saved/);
        assert.equal((await rows(A.id)).length, 0, `${name}: nothing saved`);
      } finally {
        hook.run = null;
        await undo();
      }
      // Removal: the row exists, and a change that lands during the lookup cannot remove it.
      const live = await signIn();
      const liveHash = tokenDigest(live.split("=")[1]);
      try {
        const save = submit(await search(live), "save", pl.canyon);
        assert.equal((await request(save.action, { cookie: live, body: save.fields })).status, 200);
        const remove = submit(await (await request("/participant", { cookie: live })).text(), "unsave", pl.canyon);
        hook.run = () => apply(liveHash);
        const removed = await request(remove.action, { cookie: live, body: remove.fields });
        hook.run = null;
        assert.equal(removed.status, 401, `${name}: removal`);
        assert.doesNotMatch(await removed.text(), /Removed .* from your saved programs|already removed/);
        assert.equal((await rows(A.id)).length, 1, `${name}: row kept`);
      } finally {
        hook.run = null;
        await undo();
        await db.participantSavedProgram.deleteMany({});
      }
    }
    // Afterwards, with eligibility intact, the same participant saves normally.
    const cookie = await signIn();
    const form = submit(await search(cookie), "save", pl.canyon);
    assert.equal((await request(form.action, { cookie, body: form.fields })).status, 200);
    assert.equal((await rows(A.id)).length, 1);
    await db.participantSavedProgram.deleteMany({});
  });

  it("serves the whole flow in database mode: save, reopen, sign out and in, a new app instance, ownership and expiry", async (t) => {
    const config = testConfig();
    const cookies = participantCookies(config);
    const catalog = createDatabaseCatalog(async () => db, { clock: () => new Date(+state.catalogNow) });
    function app() {
      const store = newStore();
      const auth = createParticipantAuth(store, { clock });
      return { auth, saved: createSavedPrograms({ store, auth, catalog, cookies }) };
    }
    const first = app();
    const server = await startTestServer({ participantAuth: first.auth, savedPrograms: first.saved, catalog });
    t.after(() => server.close());
    const request = (path, { cookie, body } = {}) => fetch(new URL(path, server.baseUrl), {
      method: body ? "POST" : "GET", body: body ? new URLSearchParams(body) : undefined, redirect: "manual", headers: cookie ? { Cookie: cookie } : {},
    });
    async function signIn(who) {
      const page = await request(`/participant/sign-in/${who.facility}`);
      const loginCookie = page.headers.getSetCookie()[0].split(";")[0];
      const csrf = attr(await page.text(), "csrf");
      const response = await request(`/participant/sign-in/${who.facility}`, { cookie: loginCookie, body: { csrf, docNumber: who.doc, password: passwords[who.id] } });
      assert.equal(response.status, 303);
      return response.headers.getSetCookie().find((value) => /^steadroute-participant=[\w-]{43};/.test(value)).split(";")[0];
    }
    const results = async (cookie) => (await (await request("/search", { cookie, body: { place: "", radius: "25", sort: "name", applied: "" } })).text());

    const cookieA = await signIn(A);
    const cookieB = await signIn(B);
    const form = submit(await results(cookieA), "save", pl.desert);
    const saved = await request(form.action, { cookie: cookieA, body: form.fields });
    assert.equal(saved.status, 200);
    assert.match(notices(await saved.text())[0].text, /^Saved .+ It is in your saved programs\.$/);
    assert.equal((await rows(A.id)).length, 1);

    let workspace = await (await request("/participant", { cookie: cookieA })).text();
    assert.match(workspace, new RegExp(`<a href="/programs/${pl.desert}">`));
    assert.match(await (await request("/participant", { cookie: cookieB })).text(), /You haven't saved any programs yet/);
    // The other participant's token and session cannot remove it.
    const remove = submit(workspace, "unsave", pl.desert);
    assert.equal((await request(remove.action, { cookie: cookieB, body: remove.fields })).status, 403);
    assert.equal((await rows(A.id)).length, 1);

    // Sign out and back in, then a different app instance over the same database: the shortlist is there.
    await request("/participant/sign-out", { cookie: cookieA, body: { csrf: actionToken("sign-out", cookieA.split("=")[1]) } });
    const again = await signIn(A);
    const second = app();
    const other = await startTestServer({ participantAuth: second.auth, savedPrograms: second.saved, catalog });
    t.after(() => other.close());
    const viaOther = await fetch(new URL("/participant", other.baseUrl), { headers: { Cookie: again } });
    assert.match(await viaOther.text(), new RegExp(`<a href="/programs/${pl.desert}">`));

    // Expired session: the change is refused and nothing is shown as saved.
    const replay = submit(await results(again), "save", pl.canyon);
    state.now += IDLE_MS + 1000;
    const expired = await request(replay.action, { cookie: again, body: replay.fields });
    assert.equal(expired.status, 401);
    assert.doesNotMatch(await expired.text(), /It is in your saved programs/);
    assert.equal((await rows(A.id)).length, 1);
    const live = await signIn(A);

    // The listing passes day 60: a minimal entry that shows none of its content, including the confidential location.
    const location = data.locationConfidentialDetails[0];
    state.catalogNow = new Date(+CONFIRMED + 60 * DAY);
    workspace = await (await request("/participant", { cookie: live })).text();
    assert.match(workspace, /Saved program no longer available/);
    const entry = workspace.split('<li class="saved-list__item">')[1];
    for (const hidden of [location.addressLine, location.latitude, location.longitude, "Desert Crossing", "/programs/"]) assert.ok(!entry.includes(hidden), hidden);
    assert.equal((await request(`/programs/${pl.desert}`, { cookie: live })).status, 404);
    assert.equal((await rows(A.id)).length, 1, "the reference is preserved");
    // Fresh again: it reopens normally.
    state.catalogNow = new Date(+CONFIRMED + 59 * DAY);
    workspace = await (await request("/participant", { cookie: live })).text();
    assert.match(workspace, new RegExp(`<a href="/programs/${pl.desert}">`));
    assert.equal((await request(`/programs/${pl.desert}`, { cookie: live })).status, 200);

    // Removal from the workspace is repeat-safe.
    const removal = submit(workspace, "unsave", pl.desert);
    assert.equal((await request(removal.action, { cookie: live, body: removal.fields })).status, 200);
    const repeat = await request(removal.action, { cookie: live, body: removal.fields });
    assert.deepEqual(notices(await repeat.text()).map((n) => n.text), ["That program was already removed from your saved programs."]);
    assert.equal((await rows(A.id)).length, 0);
  });
});
