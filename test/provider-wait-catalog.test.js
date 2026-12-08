import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ids } from "../prisma/seed-data.js";
import { createDatabaseCatalog } from "../src/catalog/database-catalog.js";
import { choiceName, daysName, noteName, supportName, waitDefOf } from "../src/provider/listing-waits.js";
import { startTestServer } from "./helpers.js";
import { web } from "./enrollment-fixture.js";
import { LOCATION, RIVERBEND_LOCATION, openRow, phoenixDay, plain, publishChanges, publishedRow, reviewTeam, saveDraft, startDraft, submit } from "./provider-review-fixture.js";

// The DATABASE-BACKED public catalog after reviewed waiting-period publications (PRD sections 8, 9, 10 and 23): the real
// migrations on PGlite, the real draft, submission and review routes, and the public search, profile and comparison pages
// reading the same database. Participants must see a change only when a designated reviewer publishes it. Fictional data.
const BULLHEAD = { place: "86442", radius: "25" };
const WORK = waitDefOf("WORK_START");
const OUTINGS = waitDefOf("PERSONAL_OUTINGS");
const VISITORS = waitDefOf("VISITORS");
const PHONE = waitDefOf("PHONE_USE");
const CANYON = "Canyon Path Residence";
const RIVERBEND = "Riverbend Transition House";
const DESERT = "Desert Crossing Living";
const MESA = "Mesa Grove House";
const BY_ARRANGEMENT = "By arrangement with staff (fictional).";
const NO_END = "Personal phones are held until staff approval (fictional).";
const UNCONFIRMED_FLAG = (noun) => `Waiting period not confirmed for ${noun}. Shown because you chose to include unconfirmed waiting periods. It is not a confirmed match for your limit.`;

const textOf = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const decode = (s) => plain(s.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const cards = (html) => [...html.matchAll(/class="result-card__title"[^>]*>([^<]+)</g)].map((m) => m[1]);
const cardHtml = (html, name) => html.split('<li class="result-list__item">').find((part) => part.includes(`>${name}</h3>`)) ?? "";
const cardFacts = (html, name) => Object.fromEntries([...cardHtml(html, name).matchAll(/<dt>([^<]+)<\/dt>\s*<dd>([\s\S]*?)<\/dd>/g)].map((m) => [m[1], decode(m[2])]));
const cardFlags = (html, name) => [...cardHtml(html, name).matchAll(/<p class="result-card__flag">([^<]+)<\/p>/g)].map((m) => m[1]);
const ok = (response, label = "") => { assert.equal(response.status, 200, `${label} ${response.html.slice(0, 300)}`); return response; };

const supportFor = (w, group) => ({
  [supportName(group, "type")]: "PROVIDER_CONFIRMATION", [supportName(group, "title")]: `Office letter about ${group} (fictional)`, [supportName(group, "url")]: "", [supportName(group, "date")]: phoenixDay(w.now()),
});
const propose = (w, def, choice, { days = "", note = "" } = {}) => ({
  [choiceName(def.group)]: choice, [daysName(def.group)]: choice === "CONFIRMED" ? String(days) : "", [noteName(def.group)]: note,
  ...(choice === "UNKNOWN" ? {} : supportFor(w, def.group)),
});

async function ready(t) {
  const w = await web(t);
  const people = await reviewTeam(w);
  const catalog = createDatabaseCatalog(async () => w.db, { clock: () => w.now() });
  const server = await startTestServer({ catalog });
  t.after(server.close);
  const post = async (path, fields) => {
    const res = await fetch(`${server.baseUrl}${path}`, { method: "POST", body: new URLSearchParams(fields), redirect: "manual" });
    assert.equal(res.status, 200, path);
    return res.text();
  };
  return {
    w, people,
    search: (fields = {}) => post("/search", { ...BULLHEAD, ...fields }),
    profile: async (id = LOCATION) => plain(await (await fetch(`${server.baseUrl}/programs/${id}`)).text()),
    compare: (...locations) => post("/compare", { comparison: locations.join(",") }),
    // A started draft, the editor's proposals, its submission and a different designated reviewer's publication.
    async publish(...sections) {
      const { editor, reviewer2 } = people;
      ok(await startDraft(w, editor), "start");
      ok(await saveDraft(w, editor, Object.assign({}, ...sections)), "save");
      ok(await submit(w, editor, { groups: [] }), "submit");
      const row = await openRow(w);
      ok(await publishChanges(w, reviewer2, row.id), "publish");
      return row;
    },
  };
}

describe("publication through the database-backed public catalog", () => {
  it("changes search matching, the profile and the comparison only when a reviewer publishes, never when a proposal is drafted or submitted", async (t) => {
    const { w, people, search, profile, compare, publish } = await ready(t);
    const { editor, reviewer2 } = people;
    const before = {
      sevenDays: cards(await search({ waitVisitors: "7" })),
      fourteenDays: cards(await search({ waitVisitors: "14" })),
      profile: await profile(),
      comparison: textOf(await compare(LOCATION, RIVERBEND_LOCATION)),
    };
    assert.deepEqual(before.sevenDays, [CANYON], "Canyon Path publishes seven days for visitors");
    assert.deepEqual(before.fourteenDays, [CANYON, RIVERBEND]);
    assert.ok(before.profile.includes("Visits allowed after 7 days"), "the reviewed statement");
    assert.match(before.comparison, /Allowed after 7 days/, "the typed value");
    assert.match(textOf(await search({ waitVisitors: "7" })), /Visitors Allowed after 7 days/);
    const freshness = (await publishedRow(w)).lastValidConfirmationAt.toISOString();
    const earlierVersions = await w.db.listingVersion.count({ where: { programLocationId: LOCATION, status: "SUPERSEDED" } });

    // A proposal is private to the editor and the reviewer while it is saved and while it waits for a decision.
    ok(await startDraft(w, editor));
    ok(await saveDraft(w, editor, propose(w, VISITORS, "CONFIRMED", { days: 12 })));
    const seen = async () => ({
      sevenDays: cards(await search({ waitVisitors: "7" })), twelveDays: cards(await search({ waitVisitors: "12" })), profile: await profile(), comparison: textOf(await compare(LOCATION, RIVERBEND_LOCATION)),
    });
    const saved = await seen();
    assert.deepEqual(saved.sevenDays, before.sevenDays);
    assert.deepEqual(saved.twelveDays, [CANYON], "still matched by the published seven days, not by the proposal");
    assert.equal(saved.profile, before.profile);
    assert.equal(saved.comparison, before.comparison);
    ok(await submit(w, editor, { groups: [] }));
    assert.deepEqual(await seen(), saved, "submitting changes nothing public");
    assert.equal((await publishedRow(w)).lastValidConfirmationAt.toISOString(), freshness, "and does not refresh freshness");
    assert.equal((await publishedRow(w)).status, "PUBLISHED");
    assert.equal((await openRow(w)).status, "IN_REVIEW");

    // Publication changes all three at once.
    const row = await openRow(w);
    ok(await publishChanges(w, reviewer2, row.id));
    assert.deepEqual(cards(await search({ waitVisitors: "7" })), [], "twelve days is over a seven-day limit");
    assert.deepEqual(cards(await search({ waitVisitors: "11" })), [], "and over an eleven-day limit");
    assert.deepEqual(cards(await search({ waitVisitors: "12" })), [CANYON], "and within a twelve-day one");
    assert.deepEqual(cards(await search({ waitVisitors: "14" })), [CANYON, RIVERBEND]);
    const results = await search({ waitVisitors: "12" });
    assert.equal(cardFacts(results, CANYON).Visitors, "Allowed after 12 days");
    const after = await profile();
    assert.ok(after.includes("Visits are allowed after 12 days"), "the reviewed statement follows the typed value");
    assert.equal(after.includes("Visits allowed after 7 days"), false);
    const comparison = textOf(await compare(LOCATION, RIVERBEND_LOCATION));
    assert.match(comparison, /Allowed after 12 days/);
    assert.match(comparison, /Allowed after 14 days/, "the other program is unchanged");
    // Nothing private from the proposal reaches participants.
    for (const text of [after, comparison, textOf(results)]) {
      assert.equal(text.includes("Office letter about"), false);
      assert.equal(text.includes("Fictional Editor One"), false);
    }
    // The earlier version is preserved, and other activities and programs are untouched.
    assert.equal(await w.db.listingVersion.count({ where: { programLocationId: LOCATION, status: "SUPERSEDED" } }), earlierVersions + 1, "the earlier version is kept");
    assert.ok(cards(await search({ waitWork: "0" })).includes(CANYON), "Canyon still starts work immediately");
  });

  it("matches a confirmed wait of 9, 10 and 11 days inclusively at a 10-day maximum, for each published value", async (t) => {
    const { w, search, profile, compare, publish } = await ready(t);
    const earlierVersions = await w.db.listingVersion.count({ where: { programLocationId: LOCATION, status: "SUPERSEDED" } });
    const expectations = [
      { days: 9, at9: true, at10: true, at11: true },
      { days: 10, at9: false, at10: true, at11: true },
      { days: 11, at9: false, at10: false, at11: true },
    ];
    for (const { days, at9, at10, at11 } of expectations) {
      await publish(propose(w, VISITORS, "CONFIRMED", { days }));
      const matches = async (max, extra = {}) => cards(await search({ waitVisitors: String(max), ...extra })).includes(CANYON);
      assert.equal(await matches(9), at9, `${days} days at a 9-day maximum`);
      assert.equal(await matches(10), at10, `${days} days at a 10-day maximum`);
      assert.equal(await matches(11), at11, `${days} days at an 11-day maximum`);
      const results = await search({ waitVisitors: "10", waitUnknown: "1" });
      assert.equal(cards(results).includes(CANYON), at10, `${days} days: a confirmed wait over the limit is not an unconfirmed one`);
      if (at10) {
        assert.equal(cardFacts(results, CANYON).Visitors, `Allowed after ${days} days`);
        assert.deepEqual(cardFlags(results, CANYON), [], `${days} days: a confirmed match carries no unconfirmed marker`);
      }
      assert.ok((await profile()).includes(`Visits are allowed after ${days} days`), `${days} days: the reviewed statement`);
      assert.match(textOf(await compare(LOCATION, RIVERBEND_LOCATION)), new RegExp(`Allowed after ${days} days`));
    }
    assert.equal(await w.db.listingVersion.count({ where: { programLocationId: LOCATION, status: "SUPERSEDED" } }), earlierVersions + 3, "every earlier version is kept");
  });

  it("matches a confirmed zero at a zero-day maximum, and a confirmed value at the largest integer", async (t) => {
    const { w, search, compare, profile, publish } = await ready(t);
    await publish(propose(w, PHONE, "CONFIRMED", { days: 0 }), propose(w, VISITORS, "CONFIRMED", { days: 2147483647 }));
    assert.deepEqual(cards(await search({ waitPhone: "0" })), [CANYON], "immediate phone use matches a maximum of zero");
    const facts = cardFacts(await search({ waitPhone: "0" }), CANYON);
    assert.equal(facts["Phone use"], "Allowed immediately");
    // Riverbend's fourteen days fit either limit; Canyon's confirmed 2,147,483,647 days fits only the largest one.
    assert.deepEqual(cards(await search({ waitVisitors: "2147483646" })), [RIVERBEND], "one day short of the confirmed wait");
    assert.deepEqual(cards(await search({ waitVisitors: "2147483647" })), [CANYON, RIVERBEND]);
    assert.equal(cardFacts(await search({ waitVisitors: "2147483647" }), CANYON).Visitors, "Allowed after 2,147,483,647 days");
    assert.ok((await profile()).includes("Visits are allowed after 2,147,483,647 days"));
    assert.match(textOf(await compare(LOCATION, RIVERBEND_LOCATION)), /Allowed after 2,147,483,647 days/);
    assert.equal((await w.db.listingWaitPeriod.findFirst({ where: { listingVersion: { status: "PUBLISHED", programLocationId: LOCATION }, activity: "VISITORS" } })).days, 2147483647);
  });

  it("includes conditional, indefinite and unknown waits only when chosen, marks them, and never reads unknown as zero", async (t) => {
    const { w, search, profile, compare, publish } = await ready(t);
    // Canyon Path starts with work immediately, outings and visitors after seven days, and phone use not recorded.
    // (Desert Crossing's confirmed zero days, with an overnight-shift note, also matches.)
    assert.deepEqual(cards(await search({ waitWork: "0" })), [CANYON, DESERT], "immediate work matches a zero-day maximum");
    await publish(
      propose(w, WORK, "UNKNOWN"), propose(w, OUTINGS, "INDEFINITE", { note: NO_END }), propose(w, VISITORS, "CONDITIONAL", { note: BY_ARRANGEMENT }),
      propose(w, PHONE, "CONDITIONAL", { note: BY_ARRANGEMENT }),
    );
    // Strict matching: only a confirmed number of days can satisfy a limit, so none of these four do.
    for (const [field, value] of [["waitWork", "0"], ["waitWork", "2147483647"], ["waitOutings", "2147483647"], ["waitVisitors", "2147483647"], ["waitPhone", "2147483647"]]) {
      const results = await search({ [field]: value });
      assert.equal(cards(results).includes(CANYON), false, `${field}=${value} excludes an unconfirmed wait`);
    }
    // Explicit inclusion shows them, marked, never as a confirmed match.
    const noun = { waitWork: "work", waitOutings: "personal outings", waitVisitors: "visitors", waitPhone: "phone use" };
    for (const [field, value] of [["waitWork", "0"], ["waitOutings", "30"], ["waitVisitors", "14"], ["waitPhone", "7"]]) {
      const results = await search({ [field]: value, waitUnknown: "1" });
      assert.ok(cards(results).includes(CANYON), `${field}: included on request`);
      assert.deepEqual(cardFlags(results, CANYON), [UNCONFIRMED_FLAG(noun[field])], `${field}: marked as not confirmed`);
    }
    const facts = cardFacts(await search({ waitWork: "0", waitOutings: "30", waitVisitors: "14", waitPhone: "7", waitUnknown: "1" }), CANYON);
    assert.equal(facts.Work, "Not yet confirmed");
    assert.equal(facts["Personal outings"], `Waiting period has no set end ${NO_END}`);
    assert.equal(facts.Visitors, `Depends on conditions ${BY_ARRANGEMENT}`);
    assert.equal(facts["Phone use"], `Depends on conditions ${BY_ARRANGEMENT}`);
    // A confirmed wait elsewhere is unaffected by the choice: Riverbend's 14 days is still over a 7-day limit.
    assert.equal(cards(await search({ waitVisitors: "7", waitUnknown: "1" })).includes(RIVERBEND), false);
    // The profile and the comparison say so in the same words, and publish no statement for the unknown value.
    const page = await profile();
    assert.ok(page.includes(`There is a waiting period before personal outings are allowed, with no set end: ${NO_END}`));
    assert.ok(page.includes(`When visits are allowed depends on conditions: ${BY_ARRANGEMENT}`));
    assert.ok(page.includes(`When phone use is allowed depends on conditions: ${BY_ARRANGEMENT}`));
    assert.equal(page.includes("Work may begin immediately"), false, "the superseded work statement is gone");
    assert.equal((await w.db.listingFact.findFirst({ where: { factKey: "EMPLOYMENT", listingVersion: { status: "PUBLISHED", programLocationId: LOCATION } } })).statement, null);
    const comparison = textOf(await compare(LOCATION, RIVERBEND_LOCATION));
    assert.match(comparison, /Not yet confirmed/);
    assert.match(comparison, /Depends on conditions/);
    // The other programs keep their own values.
    const others = await search({ waitVisitors: "14", waitUnknown: "1" });
    assert.ok(cards(others).includes(RIVERBEND) && cards(others).includes(DESERT) && cards(others).includes(MESA));
  });

  it("reverses a published wait through a later reviewed proposal, so participants follow the latest published value", async (t) => {
    const { w, search, profile, publish } = await ready(t);
    const earlierVersions = await w.db.listingVersion.count({ where: { programLocationId: LOCATION, status: "SUPERSEDED" } });
    await publish(propose(w, VISITORS, "CONFIRMED", { days: 30 }));
    assert.deepEqual(cards(await search({ waitVisitors: "14" })), [RIVERBEND], "thirty days no longer fits a fourteen-day limit");
    await publish(propose(w, VISITORS, "CONFIRMED", { days: 0 }));
    assert.deepEqual(cards(await search({ waitVisitors: "0" })), [CANYON], "immediate visits now fit a zero-day limit");
    assert.ok((await profile()).includes("Visits are allowed immediately"));
    await publish(propose(w, VISITORS, "UNKNOWN"));
    assert.deepEqual(cards(await search({ waitVisitors: "0" })), [], "an unknown value is never read as zero");
    assert.equal((await profile()).includes("Visits are allowed immediately"), false);
    assert.equal(await w.db.listingVersion.count({ where: { programLocationId: LOCATION, status: "SUPERSEDED" } }), earlierVersions + 3);
  });
});
