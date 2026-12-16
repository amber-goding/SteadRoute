// Participant inquiry drafts on the database store, through Prisma, the real migrations and HTTP, on PGlite
// (PostgreSQL compiled to WebAssembly, in process, one connection). Not a real PostgreSQL server or Neon: simultaneous
// requests are serialized by this engine, so the partial unique index, the revision compare-and-set and the checks
// inside each transaction are what is verified, not multi-connection contention. Fictional seed fixtures only, with
// labeled fixture clocks: the auth clock (sessions and draft times) and the catalog clock (listing freshness).
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { describe, it, before, after, beforeEach } from "node:test";
import * as data from "../prisma/seed-data.js";
import { ABSOLUTE_MS, IDLE_MS, createParticipantAuth } from "../src/auth/participant-auth.js";
import { actionToken } from "../src/auth/browser-tokens.js";
import { tokenDigest } from "../src/auth/secrets.js";
import { readDraftForm, QUESTION_MAX } from "../src/participant/inquiry-drafts.js";
import { createDatabaseInquiryStore } from "../src/participant/inquiry-store.js";
import { createDemoParticipantStore } from "../src/auth/demo-store.js";
import { createDemoCatalog } from "../src/catalog/demo-catalog.js";
import { captureLogger, startTestServer } from "./helpers.js";
import { attr, notices, unescape } from "./saved-fixture.js";
import { CATALOG_NOW, PARTICIPANT_A as A, PARTICIPANT_B as B, createInquiryWorld } from "./inquiry-fixture.js";

const { ids } = data;
const pl = ids.programLocations;
const DAY = 24 * 60 * 60 * 1000;
const CONFIRMED = new Date("2026-11-19T17:00:00.000Z"); // the fixtures' last valid confirmation
const CAPABILITY_A = data.participantCapabilities.find((c) => c.participantProfileId === data.participantProfiles[0].id);
// Distinctive fictional question text, searched for in URLs and logs.
const SECRET_WORDS = `fictional-question-marker-${randomBytes(6).toString("hex")}`;
const QUESTION = `Can I start work before my first week ends? ${SECRET_WORDS}`;

describe("participant inquiry drafts on the database store (PGlite)", () => {
  // The world's labeled fixture clocks: sessions and saved times on `state.now`; listing freshness on `state.catalogNow`.
  let world;
  let engine;
  let db;
  let passwords;
  let state;
  let clock;
  let app;
  const capture = captureLogger();
  let server;

  before(async () => {
    world = await createInquiryWorld();
    ({ engine, db, passwords, state, clock, app } = world);
    server = await startTestServer(app(capture.logger));
  });
  // Each case starts with no drafts, so one failure cannot leak into the next.
  beforeEach(async () => { if (db) await db.participantInquiryDraft.deleteMany({}); });
  after(async () => {
    await server?.close();
    await world?.close();
  });

  const urlsSeen = [];
  async function request(path, { cookie, body, base = server } = {}) {
    const url = new URL(path, base.baseUrl);
    urlsSeen.push(url.href);
    const response = await fetch(url, {
      method: body ? "POST" : "GET", body: body ? new URLSearchParams(body) : undefined, redirect: "manual", headers: cookie ? { Cookie: cookie } : {},
    });
    if (response.headers.get("location")) urlsSeen.push(response.headers.get("location"));
    return { status: response.status, location: response.headers.get("location"), html: await response.text() };
  }
  async function signIn(who, facility = who.facility, { newWindow = true } = {}) {
    // A new sign-in attempt window, so the per-account limit never interferes. A second participant signing in right
    // after the first passes newWindow: false, so the first session is still live.
    if (newWindow) state.now += 16 * 60_000;
    const page = await fetch(new URL(`/participant/sign-in/${facility}`, server.baseUrl));
    const loginCookie = page.headers.getSetCookie()[0].split(";")[0];
    const response = await fetch(new URL(`/participant/sign-in/${facility}`, server.baseUrl), {
      method: "POST", redirect: "manual", headers: { Cookie: loginCookie },
      body: new URLSearchParams({ csrf: attr(await page.text(), "csrf"), docNumber: who.doc, password: passwords[who.id] }),
    });
    assert.equal(response.status, 303, `sign-in for ${who.doc}`);
    return response.headers.getSetCookie().find((value) => /^steadroute-participant=[\w-]{43};/.test(value)).split(";")[0];
  }
  const tokenOf = (cookie) => cookie.split("=")[1];
  const drafts = (accountId) => db.participantInquiryDraft.findMany({ where: { accountId }, orderBy: { createdAt: "asc" } });
  const openDrafts = (accountId) => db.participantInquiryDraft.findMany({ where: { accountId, status: "DRAFT" } });
  const formFields = (html) => ({ csrf: attr(html, "csrf"), ...(attr(html, "revision") ? { revision: attr(html, "revision") } : {}) });
  const draftIdIn = (html) => /action="\/participant\/questions\/([0-9a-f-]{36})#question-status"/.exec(html)?.[1];
  const workspaceSection = (html) => html.split('<section class="measure questions"')[1]?.split("</section>")[0] ?? "";
  async function resetDrafts() {
    await db.participantInquiryDraft.deleteMany({});
  }
  // The store's clocks, read whenever the store asks (both are the world's labeled fixture clocks).
  const storeClock = { now: () => clock(), catalogNow: () => new Date(+state.catalogNow) };
  const sessionRow = (cookie) => db.participantSession.findUnique({ where: { tokenHash: tokenDigest(tokenOf(cookie)) } });
  // A stand-in for waiting on another transaction (PGlite has one connection, so nothing really contends): the same
  // client, except that `hook(sql, kind)` runs just before each raw query, so a test can move the fixture clocks at
  // the moment a chosen lock would have been waited for, or fail a chosen statement as a serialization failure would.
  function waitingClient(hook) {
    const wrap = (tx) => new Proxy(tx, {
      get(target, prop) {
        const value = Reflect.get(target, prop);
        if (prop === "$queryRaw" || prop === "$executeRaw") {
          return (strings, ...values) => { hook(strings.join("?"), prop); return value.call(target, strings, ...values); };
        }
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    return new Proxy(db, {
      get(target, prop) {
        if (prop === "$transaction") return (work, options) => target.$transaction((tx) => work(wrap(tx)), options);
        const value = Reflect.get(target, prop);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  }
  // Row counts of every application table, to show a draft change touches nothing else.
  async function tableCounts() {
    const tables = (await engine.query("SELECT tablename FROM pg_tables WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations' ORDER BY 1")).rows.map((r) => r.tablename);
    const counts = {};
    for (const name of tables) counts[name] = (await engine.query(`SELECT count(*)::int AS n FROM "${name}"`)).rows[0].n;
    return counts;
  }

  it("stores a private draft with trimmed text, one open draft per program, and a revision that only moves forward", async () => {
    const draft = { accountId: A.id, programLocationId: pl.canyon, topic: "EMPLOYMENT", question: "When can I start work?", createdAt: clock(), lastEditedAt: clock() };
    const created = await db.participantInquiryDraft.create({ data: draft });
    assert.equal(created.revision, 1);
    assert.equal(created.status, "DRAFT");
    // One open draft per participant and program; the same program for another participant is separate.
    await assert.rejects(db.participantInquiryDraft.create({ data: draft }), (error) => error.code === "P2002");
    await db.participantInquiryDraft.create({ data: { ...draft, accountId: B.id } });
    await assert.rejects(db.participantInquiryDraft.create({data:{...draft,correctsId:created.id,programLocationId:pl.desert}}), /correction requires a returned question/);
    // Only participant accounts; only real programs.
    await assert.rejects(db.participantInquiryDraft.create({ data: { ...draft, accountId: ids.accounts.coiiiSaguaro, programLocationId: pl.desert } }), /requires a participant account/);
    await assert.rejects(db.participantInquiryDraft.create({ data: { ...draft, programLocationId: "00000000-0000-4000-8000-000000000999" } }), (error) => error.code === "P2003");
    // The question is 1 to 1000 characters, stored trimmed, with no control characters other than line feed and tab.
    for (const question of ["", " padded", "padded\n", "a\u0000b".replace("\u0000", "\u0007"), "carriage\rreturn", "x".repeat(1001)]) {
      await assert.rejects(db.participantInquiryDraft.create({ data: { ...draft, programLocationId: pl.desert, question } }), /question_check|too long|value too long/i, JSON.stringify(question.slice(0, 20)));
    }
    const multi = await db.participantInquiryDraft.create({ data: { ...draft, programLocationId: pl.desert, question: "Line one\n\tLine twoé" } });
    // Every change moves the revision forward by exactly one; participant, program and creation time never change.
    await assert.rejects(db.participantInquiryDraft.update({ where: { id: created.id }, data: { question: "Changed" } }), /advances the revision/);
    await assert.rejects(db.participantInquiryDraft.update({ where: { id: created.id }, data: { revision: 3 } }), /advances the revision/);
    await assert.rejects(db.participantInquiryDraft.update({ where: { id: created.id }, data: { revision: 2, accountId: B.id } }), /never change/);
    await assert.rejects(db.participantInquiryDraft.update({ where: { id: created.id }, data: { revision: 2, programLocationId: pl.riverbend } }), /never change/);
    await db.participantInquiryDraft.update({ where: { id: created.id }, data: { question: "Changed", revision: 2 } });
    // A discarded draft keeps its time, never changes again, and frees the program for a new draft.
    await assert.rejects(db.participantInquiryDraft.update({ where: { id: multi.id }, data: { status: "DISCARDED", revision: 2 } }), /discarded_check/);
    await db.participantInquiryDraft.update({ where: { id: multi.id }, data: { status: "DISCARDED", discardedAt: clock(), revision: 2 } });
    await assert.rejects(db.participantInquiryDraft.update({ where: { id: multi.id }, data: { question: "Again", revision: 3 } }), /never changes/);
    await db.participantInquiryDraft.create({ data: { ...draft, programLocationId: pl.desert } });
    // The row holds the draft only: no recipient contact, consent, review, delivery or staff field.
    const columns = (await engine.query("select column_name from information_schema.columns where table_name = 'participant_inquiry_drafts' order by column_name")).rows.map((r) => r.column_name);
    assert.deepEqual(columns, ["account_id", "corrects_id", "created_at", "discarded_at", "id", "last_edited_at", "program_location_id", "question", "revision", "status", "topic"]);
    await resetDrafts();
  });

  it("validates the topic and question the way the database does", () => {
    assert.deepEqual(readDraftForm({ topic: "COSTS", question: "  Is the deposit refundable?\r\nThanks  " }).clean, { topic: "COSTS", question: "Is the deposit refundable?\nThanks" });
    assert.deepEqual(readDraftForm({ topic: "", question: "x" }).errors.map((e) => e.field), ["topic"]);
    assert.deepEqual(readDraftForm({ topic: "MADE_UP", question: "x" }).errors.map((e) => e.field), ["topic"]);
    assert.deepEqual(readDraftForm({ topic: "COSTS", question: " \n " }).errors.map((e) => e.message), ["Write your question."]);
    assert.match(readDraftForm({ topic: "COSTS", question: "x".repeat(QUESTION_MAX + 1) }).errors[0].message, /1000 characters or fewer\. It has 1001/);
    assert.equal(readDraftForm({ topic: "COSTS", question: "😀".repeat(QUESTION_MAX) }).clean.question.length, QUESTION_MAX * 2, "characters, not UTF-16 units, are counted");
    assert.match(readDraftForm({ topic: "COSTS", question: "a\u0007b" }).errors[0].message, /hidden formatting characters/);
    // Repeated fields never combine: the first value is used.
    assert.equal(readDraftForm({ topic: ["COSTS", "OTHER"], question: ["one", "two"] }).clean.question, "one");
  });

  it("runs the participant journey: ask from the profile, save, reopen from the workspace, edit and discard", async () => {
    const cookie = await signIn(A);
    // Profile: the eligible program offers Ask a question.
    let profile = await request(`/programs/${pl.canyon}`, { cookie });
    assert.equal(profile.status, 200);
    assert.match(profile.html, /This program takes questions through SteadRoute\./);
    assert.match(profile.html, new RegExp(`<a class="button button--primary" href="/participant/questions/new/${pl.canyon}">Ask a question`));
    assert.match(profile.html, /saved as a private draft that only you can see/);

    // The new-question page names the exact program and location, and says who can see the draft.
    const form = await request(`/participant/questions/new/${pl.canyon}`, { cookie });
    assert.equal(form.status, 200);
    assert.match(form.html, /<p class="question-program__name">Canyon Path Residence<\/p>/);
    assert.match(form.html, /<p class="question-program__meta">Canyon Path · Bullhead City, AZ<\/p>/);
    assert.match(form.html, /<strong>Only you can see this draft\.<\/strong>/);
    assert.match(form.html, /<form class="question-form" method="post"/);
    assert.doesNotMatch(form.html, /method="get"/i);
    for (const label of ["Who the program accepts", "Costs and payment", "Employment rules", "Something else about this program"]) assert.ok(form.html.includes(`>${label}</option>`), label);

    // Invalid entries: field errors, nothing saved, the typed text kept in the form.
    const invalid = await request(`/participant/questions/new/${pl.canyon}`, { cookie, body: { ...formFields(form.html), topic: "", question: QUESTION } });
    assert.equal(invalid.status, 400);
    assert.match(invalid.html, /There is a problem with your question/);
    assert.match(invalid.html, /<a href="#topic">Choose a topic for your question\.<\/a>/);
    assert.ok(unescape(invalid.html).includes(QUESTION), "typed text is kept in the form");
    assert.equal((await drafts(A.id)).length, 0);
    const blank = await request(`/participant/questions/new/${pl.canyon}`, { cookie, body: { ...formFields(form.html), topic: "EMPLOYMENT", question: "   " } });
    assert.equal(blank.status, 400);
    assert.equal((await drafts(A.id)).length, 0);

    // Save: the participant comes from the session, and the saved text is read back.
    const before = await tableCounts();
    const savedAt = state.now;
    const saved = await request(`/participant/questions/new/${pl.canyon}`, { cookie, body: { ...formFields(form.html), topic: "EMPLOYMENT", question: `  ${QUESTION}  ` } });
    assert.equal(saved.status, 200);
    assert.deepEqual(notices(saved.html).map((n) => [n.role, n.text]), [["status", "Draft saved. Only you can see it. It has not been sent."]]);
    let [row] = await drafts(A.id);
    assert.deepEqual([row.topic, row.question, row.revision, row.status, +row.createdAt, +row.lastEditedAt], ["EMPLOYMENT", QUESTION, 1, "DRAFT", savedAt, savedAt]);
    assert.equal(draftIdIn(saved.html), row.id);
    assert.match(saved.html, /Last saved Dec 3, 2026, \d{1,2}:\d{2} [AP]M MST\./);
    assert.match(unescape(saved.html), /When your question is ready, review and approve it\. Approval doesn't send it/);
    // Saving changed nothing but the draft table: no conversation, consent, review, task, delivery or message.
    const afterSave = await tableCounts();
    assert.deepEqual(Object.entries(afterSave).filter(([name, n]) => before[name] !== n), [["participant_inquiry_drafts", 1]]);
    // An explicit save is meaningful activity: the session's idle clock restarts at the save.
    const session = await db.participantSession.findUnique({ where: { tokenHash: tokenDigest(tokenOf(cookie)) } });
    assert.equal(+session.lastActivityAt, savedAt);

    // The same form sent again (a refresh) is already saved: no second draft.
    const repeat = await request(`/participant/questions/new/${pl.canyon}`, { cookie, body: { ...formFields(form.html), topic: "EMPLOYMENT", question: QUESTION } });
    assert.equal(repeat.status, 200);
    assert.deepEqual(notices(repeat.html).map((n) => n.text), ["This question is already saved as your draft."]);
    assert.equal((await drafts(A.id)).length, 1);

    // Workspace: listed with the program, topic, status and privacy statement; the profile now continues the draft.
    let workspace = await request("/participant", { cookie });
    let section = workspaceSection(workspace.html);
    assert.match(section, new RegExp(`<a href="/participant/questions/${row.id}">Canyon Path Residence · Employment rules</a>`));
    assert.match(section, /<p class="badge">Draft · Not sent<\/p>/);
    assert.match(section, /Canyon Path · Bullhead City, AZ/);
    assert.match(section, /Only you can see this draft\. Last saved Dec 3, 2026/);
    assert.ok(!section.includes(SECRET_WORDS), "the workspace list does not repeat the question text");
    profile = await request(`/programs/${pl.canyon}`, { cookie });
    assert.match(profile.html, new RegExp(`href="/participant/questions/${row.id}">Continue your question draft`));
    assert.doesNotMatch(profile.html, /href="\/participant\/questions\/new\//);
    // Asking again for the same program opens the existing draft.
    assert.deepEqual([(await request(`/participant/questions/new/${pl.canyon}`, { cookie })).status, (await request(`/participant/questions/new/${pl.canyon}`, { cookie })).location], [303, `/participant/questions/${row.id}`]);

    // Reopen and edit.
    state.now += 60_000;
    const opened = await request(`/participant/questions/${row.id}`, { cookie });
    assert.equal(opened.status, 200);
    assert.ok(unescape(opened.html).includes(QUESTION));
    assert.match(opened.html, /<option value="EMPLOYMENT" selected>Employment rules<\/option>/);
    assert.equal(attr(opened.html, "revision"), "1");
    const edited = await request(`/participant/questions/${row.id}`, { cookie, body: { ...formFields(opened.html), topic: "DAILY_RULES", question: `${QUESTION} Also, are visits allowed?` } });
    assert.equal(edited.status, 200);
    assert.deepEqual(notices(edited.html).map((n) => n.text), ["Draft saved. Only you can see it. It has not been sent."]);
    [row] = await drafts(A.id);
    assert.deepEqual([row.topic, row.revision, +row.lastEditedAt, +row.createdAt], ["DAILY_RULES", 2, state.now, savedAt]);
    // Sending the same edit again changes nothing.
    const again = await request(`/participant/questions/${row.id}`, { cookie, body: { ...formFields(opened.html), topic: "DAILY_RULES", question: `${QUESTION} Also, are visits allowed?` } });
    assert.deepEqual(notices(again.html).map((n) => n.text), ["There were no changes to save. Your draft is saved."]);
    assert.equal((await drafts(A.id))[0].revision, 2);
    // An older page cannot overwrite the newer text: the saved draft is shown beside the entries, nothing written.
    const stale = await request(`/participant/questions/${row.id}`, { cookie, body: { ...formFields(opened.html), topic: "COSTS", question: "Older page text" } });
    assert.equal(stale.status, 409);
    assert.match(stale.html, /This draft was changed on another page, so your changes were not saved\./);
    assert.match(stale.html, /<h2 id="saved-version" class="question-saved__title">Your saved draft<\/h2>/);
    assert.ok(stale.html.includes("Older page text"), "the entries are kept in the form");
    assert.equal(attr(stale.html, "revision"), "2", "saving from the conflict page replaces only the draft it showed");
    assert.deepEqual(await drafts(A.id).then((r) => [r[0].topic, r[0].revision]), ["DAILY_RULES", 2]);
    // Errors on edit keep the saved draft.
    const tooLong = await request(`/participant/questions/${row.id}`, { cookie, body: { ...formFields(edited.html), topic: "DAILY_RULES", question: "x".repeat(1001) } });
    assert.equal(tooLong.status, 400);
    assert.equal((await drafts(A.id))[0].revision, 2);

    // Discard: a confirmation page, then a stale or unconfirmed request is refused, then the draft leaves the workspace.
    const confirm = await request(`/participant/questions/${row.id}/discard`, { cookie });
    assert.equal(confirm.status, 200);
    assert.match(confirm.html, /Discard this question draft\?/);
    assert.match(confirm.html, /<button class="button button--primary" type="submit" name="confirm" value="discard">Discard draft<\/button>/);
    const unconfirmed = await request(`/participant/questions/${row.id}/discard`, { cookie, body: formFields(confirm.html) });
    assert.equal(unconfirmed.status, 403);
    const staleDiscard = await request(`/participant/questions/${row.id}/discard`, { cookie, body: { ...formFields(confirm.html), revision: "1", confirm: "discard" } });
    assert.equal(staleDiscard.status, 409);
    assert.equal((await openDrafts(A.id)).length, 1);
    const discarded = await request(`/participant/questions/${row.id}/discard`, { cookie, body: { ...formFields(confirm.html), confirm: "discard" } });
    assert.equal(discarded.status, 200);
    assert.deepEqual(notices(discarded.html).map((n) => n.text), ["Draft discarded. It is no longer in your workspace."]);
    assert.match(unescape(workspaceSection(discarded.html)), /You don't have any question drafts\./);
    [row] = await drafts(A.id);
    assert.deepEqual([row.status, row.revision, +row.discardedAt], ["DISCARDED", 3, state.now]);
    // A discarded draft is gone from every participant page and cannot be saved or discarded again.
    assert.equal((await request(`/participant/questions/${row.id}`, { cookie })).status, 404);
    assert.equal((await request(`/participant/questions/${row.id}/discard`, { cookie })).status, 404);
    assert.equal((await request(`/participant/questions/${row.id}`, { cookie, body: { ...formFields(edited.html), topic: "COSTS", question: "Revive" } })).status, 404);
    assert.deepEqual(notices((await request(`/participant/questions/${row.id}/discard`, { cookie, body: { ...formFields(confirm.html), confirm: "discard" } })).html).map((n) => n.text), ["That draft is no longer in your workspace."]);
    // Starting again creates a new draft; nothing carries over.
    const fresh = await request(`/participant/questions/new/${pl.canyon}`, { cookie });
    assert.equal(fresh.status, 200);
    assert.doesNotMatch(unescape(fresh.html), new RegExp(SECRET_WORDS));
    await resetDrafts();
  });

  it("keeps drafts across sign-out, a new application instance and simultaneous starts", async () => {
    let cookie = await signIn(A);
    const form = await request(`/participant/questions/new/${pl.canyon}`, { cookie });
    assert.equal((await request(`/participant/questions/new/${pl.canyon}`, { cookie, body: { ...formFields(form.html), topic: "COSTS", question: QUESTION } })).status, 200);
    await request("/participant/sign-out", { cookie, body: { csrf: actionToken("sign-out", tokenOf(cookie)) } });
    cookie = await signIn(A);
    const other = await startTestServer(app());
    try {
      const workspace = await request("/participant", { cookie, base: other });
      assert.match(workspaceSection(workspace.html), /Canyon Path Residence · Costs and payment/);
    } finally {
      await other.close();
    }
    // Eight simultaneous starts for another program create one draft (PGlite serializes them; the partial unique index
    // and the in-transaction lookup are what decide).
    await resetDrafts();
    const store = createDatabaseInquiryStore(async () => db);
    const start = () => store.startDraft({ tokenHash: tokenDigest(tokenOf(cookie)), accountId: A.id, programLocationId: pl.canyon, topic: "OTHER", question: "Same time?", clock: storeClock });
    const results = await Promise.all(Array.from({ length: 8 }, start));
    assert.deepEqual(results.map((r) => r.status).sort(), ["created", ...Array(7).fill("exists")]);
    assert.equal((await openDrafts(A.id)).length, 1);
    await resetDrafts();
  });

  it("isolates participants: another account cannot list, open, save or discard a draft", async () => {
    const cookieA = await signIn(A);
    const cookieB = await signIn(B, B.facility, { newWindow: false });
    const form = await request(`/participant/questions/new/${pl.canyon}`, { cookie: cookieA });
    const saved = await request(`/participant/questions/new/${pl.canyon}`, { cookie: cookieA, body: { ...formFields(form.html), topic: "COSTS", question: QUESTION } });
    const id = draftIdIn(saved.html);
    assert.ok(id);
    assert.doesNotMatch(workspaceSection((await request("/participant", { cookie: cookieB })).html), /Canyon Path/);
    // Direct requests with B's session: the draft is indistinguishable from one that does not exist.
    assert.equal((await request(`/participant/questions/${id}`, { cookie: cookieB })).status, 404);
    assert.equal((await request(`/participant/questions/${id}/discard`, { cookie: cookieB })).status, 404);
    // A's own form fields replayed with B's session: save is a 404, discard says nothing about A's draft.
    const replaySave = await request(`/participant/questions/${id}`, { cookie: cookieB, body: { ...formFields(saved.html), topic: "OTHER", question: "Overwritten by B" } });
    assert.equal(replaySave.status, 404);
    const replayDiscard = await request(`/participant/questions/${id}/discard`, { cookie: cookieB, body: { csrf: actionToken(`inquiry:discard:${id}`, tokenOf(cookieA)), revision: "1", confirm: "discard" } });
    assert.equal(replayDiscard.status, 200);
    assert.deepEqual(notices(replayDiscard.html).map((n) => n.text), ["That draft is no longer in your workspace."], "the same answer as for a draft that never existed");
    for (const html of [replaySave.html, replayDiscard.html]) assert.ok(!html.includes(SECRET_WORDS), "nothing of A's draft is shown");
    // B's own Canyon page offers B a new question, not A's draft.
    assert.doesNotMatch((await request(`/programs/${pl.canyon}`, { cookie: cookieB })).html, new RegExp(id));
    // A's own session with a token made for a different draft or action is refused.
    const wrongToken = await request(`/participant/questions/${id}`, { cookie: cookieA, body: { csrf: actionToken(`inquiry:discard:${id}`, tokenOf(cookieA)), revision: "1", topic: "OTHER", question: "Wrong token" } });
    assert.equal(wrongToken.status, 403);
    // Store level: B's session cannot act as A, and as B finds nothing.
    const store = createDatabaseInquiryStore(async () => db);
    const tokenHashB = tokenDigest(tokenOf(cookieB));
    assert.deepEqual(await store.saveDraft({ tokenHash: tokenHashB, accountId: A.id, draftId: id, revision: 1, topic: "OTHER", question: "x", clock: storeClock }), { status: "session" });
    assert.deepEqual(await store.saveDraft({ tokenHash: tokenHashB, accountId: B.id, draftId: id, revision: 1, topic: "OTHER", question: "x", clock: storeClock }), { status: "missing" });
    assert.deepEqual(await store.discardDraft({ tokenHash: tokenHashB, accountId: B.id, draftId: id, revision: 1, clock: storeClock }), { status: "missing" });
    assert.equal(await store.getDraft(B.id, id), null);
    const [row] = await drafts(A.id);
    assert.deepEqual([row.topic, row.question, row.revision, row.status], ["COSTS", QUESTION, 1, "DRAFT"]);
    // Malformed and unknown IDs are plain not-found pages.
    assert.equal((await request("/participant/questions/not-a-draft", { cookie: cookieA })).status, 404);
    assert.equal((await request("/participant/questions/new/not-a-program", { cookie: cookieA })).status, 404);
    assert.equal((await request("/participant/questions/00000000-0000-4000-8000-000000000999", { cookie: cookieA })).status, 404);
    // Signed out: no draft content, and a change is refused.
    const signedOut = await request(`/participant/questions/${id}`);
    assert.equal(signedOut.status, 200);
    assert.ok(!signedOut.html.includes(SECRET_WORDS));
    assert.match(signedOut.html, /Sign in to use your questions\./);
    assert.equal((await request(`/participant/questions/new/${pl.canyon}`, { body: { csrf: "x", topic: "COSTS", question: "No session" } })).status, 401);
    assert.equal((await openDrafts(A.id)).length, 1);
    await resetDrafts();
  });

  it("refuses new questions to ineligible programs, on the page and on direct requests", async () => {
    const cookie = await signIn(A);
    const store = createDatabaseInquiryStore(async () => db);
    const attempt = async (programLocationId, expected) => {
      const profile = await request(`/programs/${programLocationId}`, { cookie });
      assert.doesNotMatch(profile.html, /href="\/participant\/questions\/new\//, `${expected}: no Ask a question on the profile`);
      const page = await request(`/participant/questions/new/${programLocationId}`, { cookie });
      assert.equal(page.status, 403, expected);
      assert.ok(page.html.includes(expected), `${expected}: shown`);
      assert.doesNotMatch(page.html, /<form class="question-form"/);
      const posted = await request(`/participant/questions/new/${programLocationId}`, { cookie, body: { csrf: actionToken(`inquiry:start:${programLocationId}`, tokenOf(cookie)), topic: "COSTS", question: QUESTION } });
      assert.equal(posted.status, 403, `${expected}: direct request`);
      assert.match(posted.html, /Your question was not saved\./);
      assert.ok(unescape(posted.html).includes(QUESTION), "the unsaved text is shown read-only so it is not silently lost");
      assert.equal((await drafts(A.id)).length, 0, `${expected}: nothing saved`);
    };
    await attempt(pl.riverbend, "This is a research listing. The program doesn&#39;t take questions through SteadRoute.");
    await attempt(pl.desert, "This program doesn&#39;t take questions through SteadRoute right now.");
    await db.programLocation.update({ where: { id: pl.canyon }, data: { participationStatus: "PAUSED" } });
    try {
      await attempt(pl.canyon, "This program has paused new questions in SteadRoute.");
    } finally {
      await db.programLocation.update({ where: { id: pl.canyon }, data: { participationStatus: "PARTICIPATING" } });
    }
    // No active verified representative: an inactive organization ends every Canyon provider assignment's authority.
    await db.organization.update({ where: { id: ids.organizations.canyon }, data: { status: "INACTIVE" } });
    try {
      await attempt(pl.canyon, "No one at this program can receive questions through SteadRoute right now.");
    } finally {
      await db.organization.update({ where: { id: ids.organizations.canyon }, data: { status: "ACTIVE" } });
    }
    // A listing past day 60 is not shown at all: a 404 program page, and the store refuses too.
    state.catalogNow = new Date(+CONFIRMED + 60 * DAY);
    try {
      assert.equal((await request(`/participant/questions/new/${pl.canyon}`, { cookie })).status, 404);
      assert.equal((await request(`/participant/questions/new/${pl.canyon}`, { cookie, body: { csrf: actionToken(`inquiry:start:${pl.canyon}`, tokenOf(cookie)), topic: "COSTS", question: QUESTION } })).status, 404);
      assert.deepEqual(await store.startDraft({ tokenHash: tokenDigest(tokenOf(cookie)), accountId: A.id, programLocationId: pl.canyon, topic: "COSTS", question: "x", clock: storeClock }), { status: "program", reason: "unavailable" });
    } finally {
      state.catalogNow = new Date(CATALOG_NOW);
    }
    // A program changed between the page and the save is refused at the action.
    const page = await request(`/participant/questions/new/${pl.canyon}`, { cookie });
    assert.equal(page.status, 200);
    await db.programLocation.update({ where: { id: pl.canyon }, data: { inquiriesEnabled: false } });
    try {
      const posted = await request(`/participant/questions/new/${pl.canyon}`, { cookie, body: { ...formFields(page.html), topic: "COSTS", question: QUESTION } });
      assert.equal(posted.status, 403);
      assert.equal((await drafts(A.id)).length, 0);
    } finally {
      await db.programLocation.update({ where: { id: pl.canyon }, data: { inquiriesEnabled: true } });
    }
  });

  it("applies permission changes after a draft is saved: new questions stop, the saved draft stays usable", async () => {
    let cookie = await signIn(A);
    const form = await request(`/participant/questions/new/${pl.canyon}`, { cookie });
    const saved = await request(`/participant/questions/new/${pl.canyon}`, { cookie, body: { ...formFields(form.html), topic: "COSTS", question: QUESTION } });
    const id = draftIdIn(saved.html);
    const setCapability = (inquiriesEnabled) => db.participantCapability.update({ where: { id: CAPABILITY_A.id }, data: { inquiriesEnabled } });
    const coiii = "Your COIII needs to turn on questions for you before you can start one.";

    // The COIII turns questions off for this participant.
    await setCapability(false);
    try {
      const profile = await request(`/programs/${pl.canyon}`, { cookie });
      assert.match(profile.html, new RegExp(`href="/participant/questions/${id}">Continue your question draft`), "the saved draft stays reachable");
      // Another eligible program (Desert Crossing, opened for this check) refuses a NEW question with the reason.
      await db.programLocation.update({ where: { id: pl.desert }, data: { inquiriesEnabled: true } });
      const desert = await request(`/programs/${pl.desert}`, { cookie });
      assert.ok(desert.html.includes(coiii.replace("'", "&#39;")), "the profile explains the permission");
      assert.doesNotMatch(desert.html, /href="\/participant\/questions\/new\//);
      const page = await request(`/participant/questions/new/${pl.desert}`, { cookie });
      assert.equal(page.status, 403);
      const posted = await request(`/participant/questions/new/${pl.desert}`, { cookie, body: { csrf: actionToken(`inquiry:start:${pl.desert}`, tokenOf(cookie)), topic: "COSTS", question: QUESTION } });
      assert.equal(posted.status, 403);
      assert.equal((await openDrafts(A.id)).length, 1, "no new draft");
      // The existing draft is still listed, opens, saves and says why it can't be sent.
      assert.match(workspaceSection((await request("/participant", { cookie })).html), /Canyon Path Residence · Costs and payment/);
      const opened = await request(`/participant/questions/${id}`, { cookie });
      assert.equal(opened.status, 200);
      assert.ok(opened.html.includes(`${coiii.replace("'", "&#39;")} Your draft is kept, and you can still edit or discard it.`));
      const edited = await request(`/participant/questions/${id}`, { cookie, body: { ...formFields(opened.html), topic: "COSTS", question: `${QUESTION} Edited while off.` } });
      assert.equal(edited.status, 200);
      assert.equal((await openDrafts(A.id))[0].revision, 2);
    } finally {
      await setCapability(true);
      await db.programLocation.update({ where: { id: pl.desert }, data: { inquiriesEnabled: false } });
    }

    // The facility setting off is explained separately.
    await db.facility.update({ where: { id: A.facility }, data: { inquiriesEnabled: false } });
    try {
      const opened = await request(`/participant/questions/${id}`, { cookie });
      assert.match(unescape(opened.html), /Your facility isn't allowing new questions right now\. Your draft is kept/);
    } finally {
      await db.facility.update({ where: { id: A.facility }, data: { inquiriesEnabled: true } });
    }

    // A transfer: the old session ends; at the new facility there is no permission yet, and the draft follows the account.
    await db.participantProfile.update({ where: { accountId: A.id }, data: { currentFacilityId: B.facility } });
    try {
      assert.equal((await request(`/participant/questions/${id}`, { cookie })).status, 401);
      cookie = await signIn(A, B.facility);
      const opened = await request(`/participant/questions/${id}`, { cookie });
      assert.equal(opened.status, 200);
      assert.ok(opened.html.includes(coiii.replace("'", "&#39;")), "no capability record at the new facility means off");
    } finally {
      await db.participantProfile.update({ where: { accountId: A.id }, data: { currentFacilityId: A.facility } });
    }
    await resetDrafts();
  });

  it("refuses a save whose session ends before the write, and never shows an unconfirmed save", async () => {
    const cookie = await signIn(A);
    const form = await request(`/participant/questions/new/${pl.canyon}`, { cookie });
    state.now += IDLE_MS;
    const expired = await request(`/participant/questions/new/${pl.canyon}`, { cookie, body: { ...formFields(form.html), topic: "COSTS", question: QUESTION } });
    assert.equal(expired.status, 401);
    assert.match(expired.html, /Your session ended, so nothing was saved\. Your last saved draft is kept\./);
    assert.doesNotMatch(expired.html, /Draft saved/);
    assert.ok(!expired.html.includes(SECRET_WORDS), "the text is not shown again after the session ended");
    assert.equal((await drafts(A.id)).length, 0);
    // Store level: an account suspended after the page was read writes nothing.
    const live = await signIn(A);
    const store = createDatabaseInquiryStore(async () => db);
    await db.account.update({ where: { id: A.id }, data: { status: "SUSPENDED" } });
    try {
      assert.deepEqual(await store.startDraft({ tokenHash: tokenDigest(tokenOf(live)), accountId: A.id, programLocationId: pl.canyon, topic: "COSTS", question: "x", clock: storeClock }), { status: "session" });
    } finally {
      await db.account.update({ where: { id: A.id }, data: { status: "ACTIVE" } });
    }
    assert.equal((await drafts(A.id)).length, 0);
  });

  it("keeps a draft whose listing stops being shown: read and discard only, no program details, editable again later", async () => {
    const cookie = await signIn(A);
    const form = await request(`/participant/questions/new/${pl.canyon}`, { cookie });
    const saved = await request(`/participant/questions/new/${pl.canyon}`, { cookie, body: { ...formFields(form.html), topic: "COSTS", question: QUESTION } });
    const id = draftIdIn(saved.html);
    state.catalogNow = new Date(+CONFIRMED + 60 * DAY);
    try {
      const section = workspaceSection((await request("/participant", { cookie })).html);
      assert.match(section, /Question draft 1 · Costs and payment/);
      assert.match(unescape(section), /This program isn't available right now, so its details can't be shown\./);
      for (const hidden of ["Canyon Path", "Bullhead City"]) assert.ok(!section.includes(hidden), hidden);
      const opened = await request(`/participant/questions/${id}`, { cookie });
      assert.equal(opened.status, 200);
      assert.match(opened.html, /Program no longer available/);
      assert.ok(!opened.html.includes("Canyon Path") && !opened.html.includes("Bullhead City"));
      assert.ok(unescape(opened.html).includes(QUESTION), "the participant's own text stays readable");
      assert.doesNotMatch(opened.html, /<form class="question-form"/);
      // A save from a page opened earlier is refused and the typed text is shown back, unsaved.
      const refused = await request(`/participant/questions/${id}`, { cookie, body: { ...formFields(saved.html), topic: "COSTS", question: "Changed while hidden" } });
      assert.equal(refused.status, 409);
      assert.match(refused.html, /so your changes were not saved/);
      assert.equal((await openDrafts(A.id))[0].revision, 1);
    } finally {
      state.catalogNow = new Date(CATALOG_NOW);
    }
    const reopened = await request(`/participant/questions/${id}`, { cookie });
    assert.match(reopened.html, /<form class="question-form"/);
    assert.match(reopened.html, /Canyon Path Residence/);
    await resetDrafts();
  });

  it("keeps newer text from another page through validation errors until the participant sees the conflict and replaces it", async () => {
    const cookie = await signIn(A);
    const form = await request(`/participant/questions/new/${pl.canyon}`, { cookie });
    const created = await request(`/participant/questions/new/${pl.canyon}`, { cookie, body: { ...formFields(form.html), topic: "COSTS", question: "First saved text" } });
    const id = draftIdIn(created.html);
    // Two pages of the same draft, both at revision 1.
    const older = await request(`/participant/questions/${id}`, { cookie });
    const newer = await request(`/participant/questions/${id}`, { cookie });
    assert.equal(attr(older.html, "revision"), "1");
    // The newer page saves newer text.
    assert.equal((await request(`/participant/questions/${id}`, { cookie, body: { ...formFields(newer.html), topic: "EMPLOYMENT", question: "Newer text from the other page" } })).status, 200);
    const stored = async () => (await openDrafts(A.id)).map((r) => [r.topic, r.question, r.revision])[0];
    assert.deepEqual(await stored(), ["EMPLOYMENT", "Newer text from the other page", 2]);

    // The older page submits an invalid edit: the error page keeps the older page's revision, not the newer one.
    const invalid = await request(`/participant/questions/${id}`, { cookie, body: { ...formFields(older.html), topic: "COSTS", question: "   " } });
    assert.equal(invalid.status, 400);
    assert.equal(attr(invalid.html, "revision"), "1", "the form still says which draft it was made from");
    // A second error (too long) keeps it too, and a form that fails verification keeps it as well.
    const tooLong = await request(`/participant/questions/${id}`, { cookie, body: { ...formFields(invalid.html), topic: "COSTS", question: "x".repeat(QUESTION_MAX + 1) } });
    assert.equal(attr(tooLong.html, "revision"), "1");
    const unverified = await request(`/participant/questions/${id}`, { cookie, body: { csrf: "not-the-token", revision: "1", topic: "COSTS", question: "Older page text" } });
    assert.equal(unverified.status, 403);
    assert.equal(attr(unverified.html, "revision"), "1");
    assert.deepEqual(await stored(), ["EMPLOYMENT", "Newer text from the other page", 2], "nothing replaced the newer text");

    // The participant corrects the entry and tries again: the conflict is shown and still nothing is replaced.
    const retry = await request(`/participant/questions/${id}`, { cookie, body: { ...formFields(tooLong.html), topic: "COSTS", question: "Older page text, corrected" } });
    assert.equal(retry.status, 409);
    assert.match(retry.html, /This draft was changed on another page, so your changes were not saved\./);
    assert.match(retry.html, /<h2 id="saved-version" class="question-saved__title">Your saved draft<\/h2>/);
    assert.ok(retry.html.includes("Newer text from the other page"), "the newer saved text is shown");
    assert.ok(retry.html.includes("Older page text, corrected"), "the corrected entry is kept in the form");
    assert.deepEqual(await stored(), ["EMPLOYMENT", "Newer text from the other page", 2]);

    // Only an explicit Save draft from the conflict page replaces the newer text.
    assert.equal(attr(retry.html, "revision"), "2");
    const replaced = await request(`/participant/questions/${id}`, { cookie, body: { ...formFields(retry.html), topic: "COSTS", question: "Older page text, corrected" } });
    assert.equal(replaced.status, 200);
    assert.deepEqual(await stored(), ["COSTS", "Older page text, corrected", 3]);

    // A form without a usable revision is shown beside the saved draft, so its next save replaces only what was seen.
    const noRevision = await request(`/participant/questions/${id}`, { cookie, body: { csrf: attr(retry.html, "csrf"), topic: "OTHER", question: "No revision" } });
    assert.equal(noRevision.status, 400);
    assert.match(noRevision.html, /Your saved draft<\/h2>/);
    assert.ok(noRevision.html.includes("Older page text, corrected"));
    assert.equal(attr(noRevision.html, "revision"), "3");
    assert.deepEqual(await stored(), ["COSTS", "Older page text, corrected", 3]);
    await resetDrafts();
  });

  it("decides session expiry and listing eligibility at the write, after its locks, with a fresh reading on every retry", async () => {
    const cookie = await signIn(A);
    const tokenHash = tokenDigest(tokenOf(cookie));
    const signedInAt = state.now;
    // A saved draft to change, made directly so the session's activity time stays at sign-in.
    const draft = await db.participantInquiryDraft.create({ data: { accountId: A.id, programLocationId: pl.canyon, topic: "COSTS", question: "Saved before the wait", createdAt: clock(), lastEditedAt: clock() } });
    const unchanged = async (what) => {
      const row = await db.participantInquiryDraft.findUnique({ where: { id: draft.id } });
      assert.deepEqual([row.status, row.question, row.revision, +row.lastEditedAt], ["DRAFT", "Saved before the wait", 1, signedInAt], `${what}: draft unchanged`);
      assert.equal(+(await sessionRow(cookie)).lastActivityAt, signedInAt, `${what}: session activity unchanged`);
      assert.equal((await openDrafts(A.id)).length, 1, `${what}: no new draft`);
    };
    // One shot: when `match` first appears in a raw query, run `effect` (the time a lock wait took, or a failure).
    const onFirst = (match, effect) => {
      let fired = false;
      return createDatabaseInquiryStore(async () => waitingClient((sql, kind) => {
        if (!fired && match(sql, kind)) { fired = true; effect(); }
      }));
    };
    const draftLock = (sql) => sql.includes("FROM participant_inquiry_drafts") && sql.includes("FOR UPDATE");
    const capabilityLock = (sql) => sql.includes("FROM participant_capabilities") && sql.includes("FOR SHARE");
    const pastIdle = () => { state.now = signedInAt + IDLE_MS; };
    const save = (store, question = "Changed after the wait") => store.saveDraft({ tokenHash, accountId: A.id, draftId: draft.id, revision: 1, topic: "COSTS", question, clock: storeClock });
    const discard = (store) => store.discardDraft({ tokenHash, accountId: A.id, draftId: draft.id, revision: 1, clock: storeClock });
    const start = (store) => store.startDraft({ tokenHash, accountId: A.id, programLocationId: pl.desert, topic: "COSTS", question: "Started after the wait", clock: storeClock });

    try {
      // The session was live when each request arrived; it ends while the action waits for the draft's row lock.
      assert.deepEqual(await save(onFirst(draftLock, pastIdle)), { status: "session" });
      await unchanged("save");
      state.now = signedInAt;
      assert.deepEqual(await discard(onFirst(draftLock, pastIdle)), { status: "session" });
      await unchanged("discard");
      // A start waits on its last lock (the participant's permission), after the program and session were checked.
      await db.programLocation.update({ where: { id: pl.desert }, data: { inquiriesEnabled: true } });
      state.now = signedInAt;
      assert.deepEqual(await start(onFirst(capabilityLock, pastIdle)), { status: "session" });
      await unchanged("start");

      // A serialization failure after the decision: the retry reads the clock again, so a session that ended
      // meanwhile is refused, and the first attempt's writes were rolled back.
      state.now = signedInAt;
      const failure = () => { pastIdle(); throw Object.assign(new Error("simulated serialization failure (fixture)"), { code: "P2034" }); };
      const touchStatement = (sql, kind) => kind === "$executeRaw" && sql.includes("UPDATE participant_sessions");
      assert.deepEqual(await save(onFirst(touchStatement, failure)), { status: "session" });
      await unchanged("save retried");
      state.now = signedInAt;
      assert.deepEqual(await start(onFirst(touchStatement, failure)), { status: "session" });
      await unchanged("start retried");

      // Listing freshness at the write: the listing passes day 60 while the action waits.
      state.now = signedInAt;
      const pastDay60 = () => { state.catalogNow = new Date(+CONFIRMED + 60 * DAY); };
      assert.equal((await save(onFirst(draftLock, pastDay60))).status, "unavailable");
      state.catalogNow = new Date(CATALOG_NOW);
      await unchanged("save past day 60");
      assert.deepEqual(await start(onFirst(capabilityLock, pastDay60)), { status: "program", reason: "unavailable" });
      state.catalogNow = new Date(CATALOG_NOW);
      await unchanged("start past day 60");

      // Representation at the write: the last verified representative's authority ends while the start waits.
      const reps = { OR: [{ organizationId: ids.organizations.desert }, { program: { organizationId: ids.organizations.desert } }], permissionGroup: { in: ["PROVIDER_MANAGER", "LISTING_EDITOR", "INTAKE_STAFF"] } };
      const before = await db.accessAssignment.findMany({ where: reps, select: { id: true, effectiveUntil: true } });
      assert.ok(before.length > 0, "Desert Crossing has a fictional representative to lose");
      await db.accessAssignment.updateMany({ where: { id: { in: before.map((r) => r.id) } }, data: { effectiveUntil: new Date(signedInAt + 60_000) } });
      try {
        assert.deepEqual(await start(onFirst(capabilityLock, () => { state.now = signedInAt + 2 * 60_000; })), { status: "program", reason: "no-representative" });
      } finally {
        for (const row of before) await db.accessAssignment.update({ where: { id: row.id }, data: { effectiveUntil: row.effectiveUntil } });
      }
      state.now = signedInAt;
      await unchanged("start after representation ended");

      // Control: a wait that ends inside the limits saves, and the write uses the reading taken after the wait.
      const saved = await save(onFirst(draftLock, () => { state.now = signedInAt + IDLE_MS - 1; }), "Saved after a short wait");
      assert.equal(saved.status, "saved");
      assert.equal(+saved.draft.lastEditedAt, signedInAt + IDLE_MS - 1);
      assert.equal(+(await sessionRow(cookie)).lastActivityAt, signedInAt + IDLE_MS - 1);
    } finally {
      state.catalogNow = new Date(CATALOG_NOW);
      await db.programLocation.update({ where: { id: pl.desert }, data: { inquiriesEnabled: false } });
    }
    await resetDrafts();
  });

  it("follows effective availability on the profile when the last verified representative loses authority, keeping the saved draft", async () => {
    const cookie = await signIn(A);
    const form = await request(`/participant/questions/new/${pl.canyon}`, { cookie });
    const saved = await request(`/participant/questions/new/${pl.canyon}`, { cookie, body: { ...formFields(form.html), topic: "COSTS", question: QUESTION } });
    const id = draftIdIn(saved.html);
    const questionsRow = (html) => unescape(/<dt>Questions<\/dt><dd>([\s\S]*?)<\/dd>/.exec(html)?.[1] ?? "").replace(/<[^>]+>/g, "");
    const unavailable = "Not available right now. No one at this program can receive questions through SteadRoute at the moment.";
    // Before: signed out, the program offers sign-in to ask.
    assert.match(questionsRow((await request(`/programs/${pl.canyon}`)).html), /^This program takes questions through SteadRoute\./);
    assert.match((await request(`/programs/${pl.canyon}`)).html, /Sign in to ask a question/);

    // Every Canyon provider assignment ends; the program's question setting stays on.
    const reps = { OR: [{ organizationId: ids.organizations.canyon }, { program: { organizationId: ids.organizations.canyon } }], permissionGroup: { in: ["PROVIDER_MANAGER", "LISTING_EDITOR", "INTAKE_STAFF"] } };
    const before = await db.accessAssignment.findMany({ where: reps, select: { id: true, effectiveUntil: true } });
    assert.ok(before.length > 0);
    await db.accessAssignment.updateMany({ where: { id: { in: before.map((r) => r.id) } }, data: { effectiveUntil: clock() } });
    try {
      assert.equal((await db.programLocation.findUnique({ where: { id: pl.canyon } })).inquiriesEnabled, true, "the setting is still on");
      // Signed out: the wording says questions can't be received, and there is no sign-in-to-ask action.
      const signedOut = await request(`/programs/${pl.canyon}`);
      assert.equal(questionsRow(signedOut.html), unavailable);
      assert.doesNotMatch(signedOut.html, /Sign in to ask a question/);
      assert.doesNotMatch(signedOut.html, /takes questions through SteadRoute/);
      // Signed in with a saved draft: the same wording, and the draft stays reachable from the profile.
      const withDraft = await request(`/programs/${pl.canyon}`, { cookie });
      assert.equal(questionsRow(withDraft.html), unavailable);
      assert.match(withDraft.html, new RegExp(`href="/participant/questions/${id}">Continue your question draft`));
      assert.doesNotMatch(withDraft.html, /href="\/participant\/questions\/new\//);
      // The draft opens, says why it can't be sent, saves and stays in the workspace.
      const opened = await request(`/participant/questions/${id}`, { cookie });
      assert.equal(opened.status, 200);
      assert.ok(unescape(opened.html).includes("No one at this program can receive questions through SteadRoute right now. Your draft is kept, and you can still edit or discard it."));
      const edited = await request(`/participant/questions/${id}`, { cookie, body: { ...formFields(opened.html), topic: "COSTS", question: `${QUESTION} Edited after the change.` } });
      assert.equal(edited.status, 200);
      assert.match(workspaceSection((await request("/participant", { cookie })).html), /Canyon Path Residence · Costs and payment/);
      // Signed in without a draft for this program: the same wording, no Ask a question, and a direct request is refused.
      await resetDrafts();
      const withoutDraft = await request(`/programs/${pl.canyon}`, { cookie });
      assert.equal(questionsRow(withoutDraft.html), unavailable);
      assert.doesNotMatch(withoutDraft.html, /href="\/participant\/questions\/new\//);
      assert.doesNotMatch(withoutDraft.html, /Sign in to ask a question/);
      assert.equal((await request(`/participant/questions/new/${pl.canyon}`, { cookie })).status, 403);
    } finally {
      for (const row of before) await db.accessAssignment.update({ where: { id: row.id }, data: { effectiveUntil: row.effectiveUntil } });
    }
    // Restored representation reopens questions with no separate step.
    assert.match(questionsRow((await request(`/programs/${pl.canyon}`)).html), /^This program takes questions through SteadRoute\./);
    assert.match((await request(`/programs/${pl.canyon}`, { cookie })).html, new RegExp(`href="/participant/questions/new/${pl.canyon}">Ask a question`));
    await resetDrafts();
  });

  it("checks the session again just before every question page, and shows the signed-out page if it ended", async (t) => {
    // A second instance where the test can end the session (by moving the auth fixture clock past the two-hour absolute
    // limit) at a chosen moment: right after the entry check found it live, or right after a chosen store call returned.
    let endOnEntry = false;
    let endAfter = null;
    const end = () => { state.now += ABSOLUTE_MS; };
    const wrapAuth = (auth) => ({ ...auth, async readSession(token) {
      const session = await auth.readSession(token);
      if (session && endOnEntry) { endOnEntry = false; end(); }
      return session;
    } });
    const wrapStore = (store) => Object.fromEntries(Object.entries(store).map(([name, fn]) => [name, async (...args) => {
      const result = await fn(...args);
      if (endAfter === name) { endAfter = null; end(); }
      return result;
    }]));
    const ending = await startTestServer(app(capture.logger, { wrapStore, wrapAuth }));
    t.after(() => ending.close());

    const marker = randomBytes(6).toString("hex");
    const SAVED_TEXT = `Saved text ${marker}-saved`;
    const TYPED_TEXT = `Typed text ${marker}-typed`;
    const seedDraft = async () => {
      await resetDrafts();
      return db.participantInquiryDraft.create({ data: { accountId: A.id, programLocationId: pl.canyon, topic: "COSTS", question: SAVED_TEXT, createdAt: clock(), lastEditedAt: clock() } });
    };
    const send = async (path, cookie, body) => {
      const url = new URL(path, ending.baseUrl);
      urlsSeen.push(url.href);
      const response = await fetch(url, { method: body ? "POST" : "GET", body: body ? new URLSearchParams(body) : undefined, redirect: "manual", headers: { Cookie: cookie } });
      return { status: response.status, cookies: response.headers.getSetCookie(), html: await response.text() };
    };
    const ended = {
      opened: "Your session ended. Sign in again to continue.",
      nothing: "Your session ended, so nothing was saved. Your last saved draft is kept. Sign in again to continue.",
      already: "Your session ended. Your draft is saved, and only you can see it. Sign in again to continue.",
      saved: "Your draft was saved, then your session ended. Only you can see it, and it has not been sent. Sign in again to continue.",
      notDiscarded: "Your session ended, so the draft was not discarded. Sign in again to continue.",
      discarded: "Your draft was discarded, then your session ended. Sign in again to continue.",
    };
    // One case: a fresh session, the draft state it needs, the moment the session ends, then the request.
    async function check(label, { draft = true, when, path, body, message, after }) {
      const row = draft ? await seedDraft() : (await resetDrafts(), null);
      const cookie = await signIn(A);
      const token = tokenOf(cookie);
      if (when === "entry") endOnEntry = true; else endAfter = when;
      const response = await send(typeof path === "function" ? path(row) : path, cookie, typeof body === "function" ? body(row, token) : body);
      assert.ok(!endOnEntry && endAfter === null, `${label}: the session was ended during the request`);
      assert.equal(response.status, 401, label);
      assert.ok(unescape(response.html).includes(message), `${label}: says "${message}"`);
      assert.match(response.html, /<h1[^>]*>Participant access/, `${label}: the signed-out page`);
      for (const text of [SAVED_TEXT, TYPED_TEXT, marker]) assert.ok(!response.html.includes(text), `${label}: no question text`);
      assert.doesNotMatch(response.html, /data-participant-session|data-expires-in|question-form|Your saved draft</, `${label}: no form, draft or session timer`);
      assert.ok(response.cookies.some((value) => /^steadroute-participant=;/.test(value)), `${label}: the ended session's cookie is cleared`);
      await after?.(row);
    }
    const stays = (what) => async (row) => {
      const [current] = await openDrafts(A.id);
      assert.deepEqual([current.id, current.question, current.revision], [row.id, SAVED_TEXT, 1], `${what}: the saved draft is unchanged`);
    };
    const saveBody = (fields) => (row, token) => ({ csrf: actionToken(`inquiry:save:${row.id}`, token), revision: "1", topic: "COSTS", question: TYPED_TEXT, ...fields });
    const startBody = (fields) => (row, token) => ({ csrf: actionToken(`inquiry:start:${pl.canyon}`, token), topic: "COSTS", question: TYPED_TEXT, ...fields });
    const discardBody = (fields) => (row, token) => ({ csrf: actionToken(`inquiry:discard:${row.id}`, token), revision: "1", confirm: "discard", ...fields });
    const draftPath = (row) => `/participant/questions/${row.id}`;
    const discardPath = (row) => `/participant/questions/${row.id}/discard`;

    // Live on entry, ended before the page: opening pages, and change requests whose answer is a page.
    await check("open a draft", { when: "entry", path: draftPath, message: ended.opened, after: stays("open") });
    await check("new question page", { draft: false, when: "entry", path: `/participant/questions/new/${pl.canyon}`, message: ended.opened });
    await check("start with an error", { draft: false, when: "entry", path: `/participant/questions/new/${pl.canyon}`, body: startBody({ topic: "" }), message: ended.nothing,
      after: async () => assert.equal((await openDrafts(A.id)).length, 0) });
    await check("start, unverified", { draft: false, when: "entry", path: `/participant/questions/new/${pl.canyon}`, body: startBody({ csrf: "not-the-token" }), message: ended.nothing });
    await check("save with an error", { when: "entry", path: draftPath, body: saveBody({ question: `${TYPED_TEXT} ${"x".repeat(QUESTION_MAX)}` }), message: ended.nothing, after: stays("save error") });
    await check("save, unverified", { when: "entry", path: draftPath, body: saveBody({ csrf: "not-the-token" }), message: ended.nothing, after: stays("save unverified") });
    await check("save without a revision", { when: "entry", path: draftPath, body: saveBody({ revision: "" }), message: ended.nothing, after: stays("no revision") });
    await check("discard confirmation", { when: "entry", path: discardPath, message: ended.opened, after: stays("discard page") });
    await check("discard, unconfirmed", { when: "entry", path: discardPath, body: discardBody({ confirm: "" }), message: ended.notDiscarded, after: stays("unconfirmed") });
    // The listing not shown: the read-only page.
    state.catalogNow = new Date(+CONFIRMED + 60 * DAY);
    try {
      await check("open a draft whose listing is hidden", { when: "entry", path: draftPath, message: ended.opened, after: stays("hidden") });
      await check("save while the listing is hidden", { when: "entry", path: draftPath, body: saveBody(), message: ended.nothing, after: stays("hidden save") });
    } finally {
      state.catalogNow = new Date(CATALOG_NOW);
    }

    // Ended after the store answered: conflicts and unchanged saves wrote nothing; successful writes say so.
    await check("save from an older page (conflict)", { when: "saveDraft", path: draftPath, body: saveBody({ revision: "7" }), message: ended.nothing, after: stays("conflict") });
    await check("save with no changes", { when: "saveDraft", path: draftPath, body: saveBody({ question: SAVED_TEXT }), message: ended.already, after: stays("unchanged") });
    await check("start when a different draft exists", { when: "startDraft", path: `/participant/questions/new/${pl.canyon}`, body: startBody(), message: ended.nothing, after: stays("exists") });
    await check("start the same draft again", { when: "startDraft", path: `/participant/questions/new/${pl.canyon}`, body: startBody({ question: SAVED_TEXT }), message: ended.already, after: stays("same") });
    await check("discard from an older page", { when: "discardDraft", path: discardPath, body: discardBody({ revision: "7" }), message: ended.notDiscarded, after: stays("stale discard") });
    await check("save that succeeded", { when: "saveDraft", path: draftPath, body: saveBody(), message: ended.saved, after: async (row) => {
      const [current] = await openDrafts(A.id);
      assert.deepEqual([current.id, current.question, current.revision], [row.id, TYPED_TEXT, 2], "the save is kept");
    } });
    await check("start that succeeded", { draft: false, when: "startDraft", path: `/participant/questions/new/${pl.canyon}`, body: startBody(), message: ended.saved, after: async () => {
      assert.deepEqual((await openDrafts(A.id)).map((r) => r.question), [TYPED_TEXT], "the new draft is kept");
    } });
    await check("discard that succeeded", { when: "discardDraft", path: discardPath, body: discardBody(), message: ended.discarded, after: async (row) => {
      assert.equal((await openDrafts(A.id)).length, 0);
      assert.equal((await db.participantInquiryDraft.findUnique({ where: { id: row.id } })).status, "DISCARDED");
    } });
    await resetDrafts();
  });

  it("keeps the question text out of every URL and log line", () => {
    for (const url of urlsSeen) assert.ok(!decodeURIComponent(url).includes(SECRET_WORDS), url);
    const logged = capture.lines.join("");
    assert.ok(capture.lines.length > 20, "requests were logged");
    assert.ok(!logged.includes(SECRET_WORDS), "no log line holds question text");
    assert.ok(!logged.includes("Can I start work"), "no log line holds question text");
  });

  it("offers no question drafts in the in-memory demonstration", async (t) => {
    const store = await createDemoParticipantStore();
    const demo = await startTestServer({ catalog: createDemoCatalog(), participantAuth: createParticipantAuth(store, { isDemo: true }) });
    t.after(() => demo.close());
    const page = await request(`/programs/${pl.canyon}`, { base: demo });
    assert.doesNotMatch(page.html, /\/participant\/questions\//);
    // Not mounted: the participant area's closed page, as for any other unbuilt participant path.
    assert.equal((await request(`/participant/questions/new/${pl.canyon}`, { base: demo })).status, 403);
  });
});
