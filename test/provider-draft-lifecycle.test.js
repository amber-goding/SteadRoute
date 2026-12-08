import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ids } from "../prisma/seed-data.js";
import { createDatabaseCatalog } from "../src/catalog/database-catalog.js";
import { startTestServer } from "./helpers.js";
import { address, web } from "./enrollment-fixture.js";
import {
  COST, DISCARD_REASON, LOCATION, RIVERBEND, RIVERBEND_LOCATION, WITHDRAW_REASON, discard, draftPath, grantEditor, lifecyclePath, openRow, page, publishChanges, publishedRow,
  returnChanges, review, reviewPath, reviewTeam, saveDraft, send, setReentry, shownSnapshot, startDraft, submissionsOf, submit, submitted, withdraw,
} from "./provider-review-fixture.js";

// The provider listing draft lifecycle in the fictional enrollment demo (PRD sections 8, 9, 23): an authorized listing
// editor withdraws a submission from review or discards a draft. The database is PGlite through Prisma and the real
// migrations: one connection, so simultaneous requests are serialized by this engine rather than racing between
// connections. Everything is fictional.
const DAY = 24 * 60 * 60 * 1000;
const DESERT_LOCATION = ids.programLocations.desert;
const BASE_CONFIRMED = new Date("2026-11-19T17:00:00.000Z");
const NIL = "00000000-0000-4000-8000-000000000000";
const json = (value) => JSON.stringify(value);
const count = (w, model, where = {}) => w.db[model].count({ where });
const accountOf = async (w, person) => (await w.db.account.findUnique({ where: { organizationalEmail: person.email } })).id;
const ready = async (t) => { const w = await web(t); return { w, people: await reviewTeam(w) }; };

// Everything an action must leave alone (or change exactly), as one comparable string.
const state = async (w) => json({
  versions: await w.db.listingVersion.findMany({ orderBy: { id: "asc" } }),
  locations: await w.db.programLocation.findMany({ orderBy: { id: "asc" } }),
  evidence: await w.db.sourceEvidence.findMany({ orderBy: { id: "asc" } }),
  submissions: await w.db.listingSubmission.findMany({ orderBy: { id: "asc" } }),
  checks: await w.db.listingReviewCheck.count(),
  events: await w.db.listingLifecycleEvent.findMany({ orderBy: { id: "asc" } }),
  edits: await w.db.listingDraftEdit.findMany({ orderBy: { id: "asc" } }),
});
// What participants rely on: the published versions with their evidence, and every program-location's settings.
const publicState = async (w) => json({
  published: await w.db.listingVersion.findMany({ where: { status: "PUBLISHED" }, orderBy: { id: "asc" } }),
  evidence: await w.db.sourceEvidence.findMany({ where: { listingVersion: { status: "PUBLISHED" } }, orderBy: { id: "asc" } }),
  locations: await w.db.programLocation.findMany({ orderBy: { id: "asc" } }),
});
// Another version becomes the published one while a draft is open (reinstatement and other publication paths are not built).
async function moveBase(w) {
  const base = await publishedRow(w);
  await w.db.listingVersion.update({ where: { id: base.id }, data: { status: "SUPERSEDED" } });
  const moved = await w.db.listingVersion.create({ data: {
    programLocationId: LOCATION, versionNumber: 9, listingType: "PROVIDER_MANAGED", status: "PUBLISHED", reviewedById: base.reviewedById, reviewedAt: BASE_CONFIRMED,
    publishedById: base.reviewedById, publishedAt: BASE_CONFIRMED, lastValidConfirmationAt: BASE_CONFIRMED,
  } });
  await setReentry(w, moved.id);
  return moved;
}
const lapse = (w, row) => w.db.listingVersion.update({ where: { id: row.id }, data: { lastValidConfirmationAt: new Date(+w.now() - 61 * DAY) } });
// A fictional trigger that fails the last write of an action, to show nothing else it wrote survives.
const failing = async (w, table, when) => {
  await w.db.$executeRawUnsafe(`CREATE FUNCTION fictional_failure() RETURNS trigger AS $$ BEGIN IF ${when} THEN RAISE EXCEPTION 'fictional failure'; END IF; RETURN NEW; END; $$ LANGUAGE plpgsql`);
  await w.db.$executeRawUnsafe(`CREATE TRIGGER zz_fictional_failure BEFORE UPDATE ON ${table} FOR EACH ROW EXECUTE FUNCTION fictional_failure()`);
  return async () => {
    await w.db.$executeRawUnsafe(`DROP TRIGGER zz_fictional_failure ON ${table}`);
    await w.db.$executeRawUnsafe("DROP FUNCTION fictional_failure()");
  };
};

describe("withdrawing a submission from review", () => {
  it("takes the exact submission back to an editable draft, keeps its history and changes nothing public", async (t) => {
    const { w, people } = await ready(t);
    const { editor, editor2 } = people;
    const row = await submitted(w, people, { over: { ...COST, summary: "WITHDRAWN-ONLY OVERVIEW" }, groups: ["summary", "recurringCost"] });
    const [submission] = await submissionsOf(w, row.id);
    assert.deepEqual([row.status, row.revision, submission.outcome], ["IN_REVIEW", 2, "PENDING"]);
    const evidence = json(await w.db.sourceEvidence.findMany({ where: { listingVersionId: row.id }, orderBy: { id: "asc" } }));
    const publicBefore = await publicState(w);

    // The page that asks for confirmation names the exact draft, submission and revision, and offers Cancel. Reading changes nothing.
    const inReview = await page(w, draftPath(), editor);
    assert.match(inReview.html, /Withdraw from review/);
    assert.ok(inReview.html.includes(`href="${lifecyclePath("withdraw")}"`));
    const before = await state(w);
    const confirmation = await page(w, lifecyclePath("withdraw"), editor);
    assert.equal(confirmation.status, 200);
    assert.ok(confirmation.html.includes(`name="draftId" value="${row.id}"`));
    assert.ok(confirmation.html.includes(`name="submissionId" value="${submission.id}"`));
    assert.ok(confirmation.html.includes(`name="revision" value="${row.revision}"`));
    assert.match(confirmation.html, /becomes editable again at revision 3/);
    assert.match(confirmation.html, /Nothing from this submission carries over as approval/);
    assert.ok(confirmation.html.includes(`href="${draftPath()}">Cancel and go back to the draft`));
    assert.equal(await state(w), before);

    const response = await withdraw(w, editor);
    assert.equal(response.status, 200);
    assert.match(response.html, /Draft 3 was withdrawn from review\. It is editable again at revision 3\. Nothing was published, and participants still see the published version\./);

    // The same draft, editable at the next revision; the submission is withdrawn, not decided, and otherwise unchanged.
    const after = await openRow(w);
    assert.deepEqual([after.id, after.status, after.revision, after.baseVersionId, after.summary], [row.id, "DRAFT", 3, row.baseVersionId, "WITHDRAWN-ONLY OVERVIEW"]);
    assert.equal(after.publishedAt, null);
    assert.equal(after.lastValidConfirmationAt, null);
    const [withdrawn] = await submissionsOf(w, row.id);
    assert.deepEqual([withdrawn.id, withdrawn.outcome, withdrawn.decidedById, withdrawn.decidedAt, withdrawn.decisionReason, withdrawn.appliedConfirmationAt], [submission.id, "WITHDRAWN", null, null, null, null]);
    assert.equal(json({ ...withdrawn, outcome: 0, updatedAt: 0 }), json({ ...submission, outcome: 0, updatedAt: 0 }), "the submitted content is kept exactly as submitted");
    assert.equal(json(await w.db.sourceEvidence.findMany({ where: { listingVersionId: row.id }, orderBy: { id: "asc" } })), evidence, "evidence is kept, not rewritten");
    assert.equal(await count(w, "listingReviewCheck"), 0);

    // Who, when, what and why are recorded.
    const [event] = await w.db.listingLifecycleEvent.findMany();
    assert.deepEqual(
      [event.listingVersionId, event.submissionId, event.action, event.actorId, event.actorPermissionGroup, event.revision, event.reason, event.confirmed, event.occurredAt.toISOString()],
      [row.id, submission.id, "WITHDRAWN", await accountOf(w, editor), "LISTING_EDITOR", 2, WITHDRAW_REASON, true, w.now().toISOString()],
    );

    // Nothing public moved: the published version, its evidence, and every program-location's settings.
    assert.equal(await publicState(w), publicBefore);
    assert.equal((await publishedRow(w)).recurringCostMaxCents, 17500);

    // The draft is open again for any editor of the program, with the withdrawal and its reason shown, and it can be saved.
    for (const person of [editor, editor2]) {
      const view = await page(w, draftPath(), person);
      assert.match(view.html, /Withdrawn from review\./);
      assert.ok(view.html.includes(WITHDRAW_REASON));
      assert.match(view.html, /Withdrawn by an editor/);
      assert.match(view.html, /Save draft/);
      assert.equal(view.html.includes("In review. Locked against editing."), false);
    }
    assert.equal((await saveDraft(w, editor2, { summary: "WITHDRAWN-ONLY OVERVIEW, edited" })).status, 200);
    assert.match((await page(w, `/provider/programs/${ids.programs.canyon}/listing`, editor)).html, /You withdrew draft 3 from review/);
  });

  it("needs a reason and an explicit confirmation, keeps what was typed, and cancelling changes nothing", async (t) => {
    const { w, people } = await ready(t);
    const { editor } = people;
    await submitted(w, people);
    const before = await state(w);
    const problem = (label, args, pattern) => async () => {
      const response = await withdraw(w, editor, args);
      assert.equal(response.status, 400, label);
      assert.match(response.html, /There is a problem with this withdrawal/, label);
      assert.match(response.html, /Nothing was withdrawn/, label);
      assert.match(response.html, pattern, label);
      assert.equal(await state(w), before, `${label}: nothing is written`);
      return response;
    };
    const REASON = /Enter a reason of up to 500 characters on one line\./;
    const CONFIRM = /Confirm that you want to withdraw these changes from review\./;
    const unconfirmed = await problem("no confirmation", { confirm: false, reason: "Fictional: typed but unconfirmed" }, CONFIRM)();
    assert.ok(unconfirmed.html.includes('value="Fictional: typed but unconfirmed"'), "the reason typed comes back");
    assert.doesNotMatch(unconfirmed.html, /id="confirm"[^>]*checked/);
    assert.match(unconfirmed.html, /href="#confirm"/);
    await problem("no reason", { reason: null }, REASON)();
    await problem("a blank reason", { reason: "    " }, REASON)();
    await problem("a reason of 501 characters", { reason: "x".repeat(501) }, REASON)();
    await problem("a reason on two lines", { reason: "one\ntwo" }, REASON)();
    await problem("a reason with a control character", { reason: "one\u0007two" }, REASON)();
    await problem("a confirmation that is not yes", { over: { confirm: "on" } }, CONFIRM)();
    await problem("a confirmation of true", { over: { confirm: "true" } }, CONFIRM)();
    const both = await withdraw(w, editor, { confirm: false, reason: "" });
    assert.equal(both.status, 400);
    assert.match(both.html, REASON);
    assert.match(both.html, CONFIRM);
    const ticked = await problem("a missing reason keeps the ticked confirmation", { reason: null }, REASON)();
    assert.match(ticked.html, /id="confirm"[^>]*checked/);

    // Cancel is the draft page: opening it again changes nothing, and the draft is still in review.
    assert.equal((await page(w, draftPath(), editor)).status, 200);
    assert.equal(await state(w), before);
    assert.equal((await openRow(w)).status, "IN_REVIEW");
    assert.equal(await count(w, "listingLifecycleEvent"), 0);

    // A reason is kept as typed (trimmed) and shown escaped, never as markup; spoofed fields are ignored.
    const reason = "  Fictional: <b>confirm</b> the amount & dates  ";
    const done = await withdraw(w, editor, { reason, over: { programId: RIVERBEND, role: "PROVIDER_MANAGER", actorId: NIL } });
    assert.equal(done.status, 200);
    assert.equal(done.raw.includes("<b>confirm</b>"), false, "escaped in the page");
    assert.equal((await w.db.listingLifecycleEvent.findFirst()).reason, reason.trim());
    assert.equal(await count(w, "listingLifecycleEvent"), 1);
  });

  it("is open only to a currently authorized listing editor for the program", async (t) => {
    const { w, people } = await ready(t);
    const { editor, manager, intake, reviewer, enroll } = people;
    const row = await submitted(w, people);
    const before = await state(w);
    // A manager, intake staff member, designated reviewer and administrator confer nothing, and one uniform answer.
    for (const [label, actor] of [["manager", manager], ["intake staff", intake], ["reviewer", reviewer], ["administrator", w.admin]]) {
      assert.equal((await page(w, lifecyclePath("withdraw"), actor)).status, 403, `${label}: confirmation page`);
      assert.equal((await withdraw(w, actor)).status, 403, label);
    }
    // No session, forged and borrowed tokens, another program's location, and the listener outside the workstation.
    assert.equal((await page(w, lifecyclePath("withdraw"), undefined)).status, 303);
    assert.equal((await send(w, lifecyclePath("withdraw"), undefined, { csrf: "x" })).status, 401);
    assert.equal((await withdraw(w, editor, { csrf: "forged" })).status, 403);
    assert.equal((await withdraw(w, editor, { csrf: w.ptoken("draft-withdraw", LOCATION, manager.session) })).status, 403, "a token made for someone else");
    assert.equal((await withdraw(w, editor, { csrf: w.ptoken("draft-discard", LOCATION, editor.session) })).status, 403, "a token for another action");
    assert.equal((await withdraw(w, editor, { csrf: w.ptoken("draft-submit", LOCATION, editor.session) })).status, 403);
    assert.equal((await withdraw(w, editor, { csrf: w.ptoken("draft-withdraw", DESERT_LOCATION, editor.session) })).status, 403, "a token for another location");
    assert.equal((await withdraw(w, editor, { location: DESERT_LOCATION })).status, 403, "another program's location");
    assert.notEqual((await page(w, lifecyclePath("withdraw"), editor, w.outside)).status, 200);
    assert.notEqual((await send(w, lifecyclePath("withdraw"), editor, { csrf: w.ptoken("draft-withdraw", LOCATION, editor.session) }, w.outside)).status, 200);
    // An editor of another program holds nothing here, though that program's own page opens for them.
    await grantEditor(w, intake, RIVERBEND);
    assert.equal((await page(w, `/provider/programs/${RIVERBEND}/listing/${RIVERBEND_LOCATION}/draft`, intake)).status, 200);
    assert.equal((await withdraw(w, intake)).status, 403);
    assert.equal((await page(w, lifecyclePath("withdraw"), intake)).status, 403);
    assert.equal(await state(w), before, "no refusal wrote anything");

    // Authority is rechecked in the writing transaction: each person opens the page while authorized, then loses it.
    const cases = [
      ["suspended", { status: "SUSPENDED", suspendedAt: new Date("2026-12-05T00:00:00Z"), suspendedById: ids.accounts.administrator, suspensionReason: "Fictional" }],
      ["expired", { effectiveUntil: new Date("2026-12-04T00:00:00Z") }],
      ["unverified", { verificationReference: null }],
      ["revoked", { status: "REVOKED", revokedAt: new Date("2026-12-05T00:00:00Z"), revokedById: ids.accounts.administrator, revocationReason: "Fictional" }],
    ];
    for (const [label, data] of cases) {
      const actor = await enroll(address(`editor.${label}.lifecycle`), "LISTING_EDITOR", `Fictional Editor ${label}`);
      assert.equal((await page(w, lifecyclePath("withdraw"), actor)).status, 200, `${label}: authorized before the change`);
      await w.db.accessAssignment.updateMany({ where: { account: { organizationalEmail: actor.email }, permissionGroup: "LISTING_EDITOR" }, data });
      assert.ok([401, 403].includes((await withdraw(w, actor)).status), `${label}: refused after`);
      assert.equal(await state(w), before, `${label}: nothing written`);
    }
    // A refused request ends that session, so each of these uses an editor who has not been refused yet.
    const suspended = await enroll(address("editor.account.lifecycle"), "LISTING_EDITOR", "Fictional Editor account");
    assert.equal((await page(w, lifecyclePath("withdraw"), suspended)).status, 200);
    await w.db.account.update({ where: { id: await accountOf(w, suspended) }, data: { status: "SUSPENDED" } });
    assert.ok([401, 403].includes((await withdraw(w, suspended)).status), "a suspended account");
    const inactive = await enroll(address("editor.org.lifecycle"), "LISTING_EDITOR", "Fictional Editor org");
    assert.equal((await page(w, lifecyclePath("withdraw"), inactive)).status, 200);
    await w.db.organization.update({ where: { id: ids.organizations.canyon }, data: { status: "INACTIVE" } });
    assert.ok([401, 403].includes((await withdraw(w, inactive)).status), "an inactive organization");
    await w.db.organization.update({ where: { id: ids.organizations.canyon }, data: { status: "ACTIVE" } });
    assert.equal(await state(w), before);
    assert.equal((await openRow(w)).id, row.id);

    // A manager is a listing editor only with an explicit editor assignment of their own.
    await grantEditor(w, manager);
    assert.equal((await withdraw(w, manager)).status, 200);
    assert.equal(await count(w, "listingLifecycleEvent"), 1);
  });

  it("binds the action to the exact draft, submission and revision and explains a stale page", async (t) => {
    const { w, people } = await ready(t);
    const { editor, editor2, reviewer } = people;
    const row = await submitted(w, people);
    const [first] = await submissionsOf(w, row.id);
    const before = await state(w);
    const cases = [
      ["a draft ID that is not this draft", { draftId: NIL }, /no longer the draft in review/],
      ["a malformed draft ID", { draftId: "not-an-id" }, /no longer the draft in review/],
      ["no draft ID", { draftId: "" }, /no longer the draft in review/],
      ["a submission ID that is not this submission", { submissionId: NIL }, /submitted again, or changed/],
      ["a malformed submission ID", { submissionId: "x" }, /submitted again, or changed/],
      ["no submission ID", { submissionId: "" }, /submitted again, or changed/],
      ["an old revision", { revision: 1 }, /submitted again, or changed/],
      ["a later revision", { revision: 3 }, /submitted again, or changed/],
      ["a malformed revision", { revision: "2abc" }, /submitted again, or changed/],
      ["no revision", { revision: "" }, /submitted again, or changed/],
    ];
    for (const [label, args, pattern] of cases) {
      const response = await withdraw(w, editor, args);
      assert.equal(response.status, 409, label);
      assert.match(response.html, pattern, label);
      assert.match(response.html, /Nothing was withdrawn/, label);
      assert.equal(await state(w), before, `${label}: nothing is written`);
    }

    // A reviewer returned it while the page was open: the form's state is gone, and the message says what happened.
    assert.equal((await returnChanges(w, reviewer, row.id)).status, 200);
    const returned = await withdraw(w, editor, { draftId: row.id, submissionId: first.id, revision: 2 });
    assert.equal(returned.status, 409);
    assert.match(returned.html, /A reviewer returned draft 3 for changes after this page was opened/);
    // Submitted again, withdrawn, and withdrawn a second time with the same form.
    assert.equal((await submit(w, editor, { groups: [] })).status, 200);
    const [, second] = await submissionsOf(w, row.id);
    assert.equal((await withdraw(w, editor)).status, 200);
    const again = await withdraw(w, editor2, { draftId: row.id, submissionId: second.id, revision: second.submittedRevision });
    assert.equal(again.status, 409);
    assert.match(again.html, /Draft 3 was already withdrawn from review/);
    // Submitted a third time: the second submission's form can no longer act on the third.
    assert.equal((await submit(w, editor, { groups: [] })).status, 200);
    const [, , third] = await submissionsOf(w, row.id);
    const mid = await state(w);
    const replaced = await withdraw(w, editor, { draftId: row.id, submissionId: second.id, revision: second.submittedRevision });
    assert.equal(replaced.status, 409);
    assert.match(replaced.html, /submitted again, or changed/);
    assert.equal(await state(w), mid);
    // Published while the form was open.
    assert.equal((await publishChanges(w, reviewer, row.id)).status, 200);
    const published = await withdraw(w, editor, { draftId: row.id, submissionId: third.id, revision: third.submittedRevision });
    assert.equal(published.status, 409);
    assert.match(published.html, /Draft 3 was published after this page was opened, so it can't be withdrawn/);
    // A draft that no longer exists, or never did.
    assert.match((await withdraw(w, editor, { draftId: NIL, submissionId: NIL, revision: 1 })).html, /This listing has no changes in review/);
    assert.equal((await startDraft(w, editor)).status, 200);
    const next = await openRow(w);
    assert.equal((await discard(w, editor)).status, 200);
    const gone = await withdraw(w, editor, { draftId: next.id, submissionId: NIL, revision: 1 });
    assert.equal(gone.status, 409);
    assert.match(gone.html, /Draft 4 was discarded\. Nothing was withdrawn/);
  });

  it("invalidates the old save, submit and decision forms, and needs a fresh submission and whole-listing confirmation", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer } = people;
    const row = await submitted(w, people, { whole: true });
    const [first] = await submissionsOf(w, row.id);
    assert.equal(first.confirmsWholeListing, true);
    assert.match(first.confirmedSnapshotDigest, /^[0-9a-f]{64}$/);
    assert.equal((await withdraw(w, editor)).status, 200);
    const draft = await openRow(w);
    assert.deepEqual([draft.status, draft.revision], ["DRAFT", 3]);

    // Forms made for the submitted revision (an editor's save and submit, a reviewer's publish and return) all stop.
    const before = await state(w);
    assert.equal((await saveDraft(w, editor, { summary: "From an old page" }, { revision: 2 })).status, 409);
    assert.equal((await submit(w, editor, { groups: [], revision: 2 })).status, 409);
    const decided = await publishChanges(w, reviewer, row.id, { submission: first.id, revision: 2 });
    assert.equal(decided.status, 409);
    assert.match(decided.html, /The editor withdrew these changes from review, so there is nothing to decide/);
    const returned = await returnChanges(w, reviewer, row.id, { submission: first.id, revision: 2 });
    assert.equal(returned.status, 409);
    assert.match(returned.html, /The editor withdrew these changes from review/);
    assert.equal(await state(w), before, "none of the old forms wrote anything");

    // A whole-listing confirmation was made against revision 2's exact snapshot; the draft at revision 3 shows another.
    const fresh = await shownSnapshot(w, editor, draftPath());
    assert.match(fresh, /^[0-9a-f]{64}$/);
    assert.notEqual(fresh, first.confirmedSnapshotDigest);
    const stale = await submit(w, editor, { groups: [], whole: true, snapshot: first.confirmedSnapshotDigest });
    assert.equal(stale.status, 400);
    assert.match(stale.html, /details shown to you have changed/);
    assert.doesNotMatch(stale.html, /id="whole"[^>]*checked/, "unticked, so it must be confirmed again");
    assert.equal((await submit(w, editor, { groups: [], attest: false })).status, 400, "the accuracy attestation is made again too");
    assert.equal(await state(w), before);

    // A fresh submission without the whole-listing confirmation: nothing is carried over from the first.
    assert.equal((await submit(w, editor, { groups: [] })).status, 200);
    const [, second] = await submissionsOf(w, row.id);
    assert.notEqual(second.id, first.id);
    assert.deepEqual([second.outcome, second.submittedRevision, second.confirmsWholeListing, second.confirmedSnapshotDigest], ["PENDING", 3, false, null]);
    assert.deepEqual(
      (await submissionsOf(w, row.id))[0].confirmedSnapshotDigest, first.confirmedSnapshotDigest, "the withdrawn submission keeps what it recorded",
    );
    // The first submission's form can no longer decide anything; the second is decided as itself.
    const old = await publishChanges(w, reviewer, row.id, { submission: first.id, revision: 2 });
    assert.equal(old.status, 409);
    assert.match(old.html, /submission changed after the page was loaded/);
    assert.equal((await publishChanges(w, reviewer, row.id)).status, 200);
    const [wasWithdrawn, published] = await submissionsOf(w, row.id);
    assert.deepEqual([wasWithdrawn.outcome, wasWithdrawn.confirmationBasis, wasWithdrawn.appliedConfirmationAt], ["WITHDRAWN", null, null]);
    // The withdrawn whole-listing confirmation never renewed the clock: the base's date carries forward.
    assert.deepEqual([published.outcome, published.confirmationBasis, published.appliedConfirmationAt.toISOString()], ["PUBLISHED", "CARRIED_FORWARD", BASE_CONFIRMED.toISOString()]);
    assert.equal((await publishedRow(w)).lastValidConfirmationAt.toISOString(), BASE_CONFIRMED.toISOString());
  });

  it("is allowed when the base listing moved or lapsed, and never publishes, reinstates or refreshes anything", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer } = people;
    const row = await submitted(w, people);
    const base = await publishedRow(w);
    // Lapsed past day 60 while in review: a reviewer cannot publish, but the editor can take the changes back.
    await lapse(w, base);
    const lapsedBase = await publishedRow(w);
    const catalog = createDatabaseCatalog(async () => w.db, { clock: () => w.now() });
    assert.equal((await catalog.listPublished()).some((r) => r.programLocationId === LOCATION), false);
    assert.equal((await publishChanges(w, reviewer, row.id)).status, 409);
    const publicBefore = await publicState(w);
    assert.equal((await withdraw(w, editor)).status, 200);
    assert.equal(await publicState(w), publicBefore);
    assert.deepEqual(await publishedRow(w), lapsedBase, "the lapsed published version is exactly as it was: not reinstated, not refreshed");
    assert.equal((await catalog.listPublished()).some((r) => r.programLocationId === LOCATION), false);
    const view = await page(w, draftPath(), editor);
    assert.match(view.html, /past its 60-day freshness date/);
    assert.equal((await submit(w, editor, { groups: [] })).status, 409, "an overdue listing still can't take changes");
    // It can be discarded, and a new draft may be started (which, like any draft, does not confirm the listing).
    assert.equal((await discard(w, editor)).status, 200);
    assert.deepEqual(await publishedRow(w), lapsedBase);
    assert.equal((await startDraft(w, editor)).status, 200);
    assert.equal((await openRow(w)).baseVersionId, base.id);
    assert.deepEqual(await publishedRow(w), lapsedBase);
    assert.equal((await catalog.listPublished()).some((r) => r.programLocationId === LOCATION), false);
  });

  it("shows the reviewer that the editor withdrew the changes, not their content, and never as a decision", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer, reviewer2 } = people;
    const row = await submitted(w, people, { over: { ...COST, summary: "WITHDRAWN-ONLY OVERVIEW" }, groups: ["summary", "recurringCost"] });
    assert.ok((await page(w, reviewPath(), reviewer)).html.includes(`/provider/reviews/${row.id}`), "in review, it is in the reviewer's queue");
    assert.ok((await review(w, reviewer, row.id)).html.includes("WITHDRAWN-ONLY OVERVIEW"), "in review, a reviewer reads the proposed content");
    assert.equal((await withdraw(w, editor)).status, 200);

    const queue = await page(w, reviewPath(), reviewer);
    assert.match(queue.html, /No listing changes are waiting for review/);
    assert.match(queue.html, /No review decisions have been recorded yet/, "a withdrawal is not a decision");
    assert.match(queue.html, /Withdrawn by editors/);
    assert.ok(queue.html.includes("Fictional Editor One") && queue.html.includes(WITHDRAW_REASON));
    const detail = await review(w, reviewer, row.id);
    assert.equal(detail.status, 200);
    assert.match(detail.html, /The editor withdrew these changes from review/);
    assert.match(detail.html, /Withdrawn by the editor/);
    assert.match(detail.html, /This is the editor's action, not a reviewer's decision/);
    assert.ok(detail.html.includes(WITHDRAW_REASON));
    for (const absent of ["WITHDRAWN-ONLY OVERVIEW", "Proposed changes", "Exact version being reviewed", "Approve publication", "Return for changes", "Publication minimums"]) {
      assert.equal(detail.html.includes(absent), false, `${absent} is not shown`);
    }
    assert.equal((await page(w, reviewPath(), reviewer2)).status, 200);
    // The editor edits it again: still nothing of the editor's work in progress reaches a reviewer.
    assert.equal((await saveDraft(w, editor, { summary: "EDITED AFTER WITHDRAWAL" })).status, 200);
    assert.equal((await review(w, reviewer, row.id)).html.includes("EDITED AFTER WITHDRAWAL"), false);
    // Submitted again, it is waiting for review once more, with its content, and the history shows both.
    assert.equal((await submit(w, editor, { groups: ["summary"] })).status, 200);
    const again = await review(w, reviewer, row.id);
    assert.ok(again.html.includes("EDITED AFTER WITHDRAWAL"));
    assert.match(again.html, /Approve publication/);
    assert.match(again.html, /Waiting for review/);
    assert.match(again.html, /Withdrawn by the editor/);
  });
});

describe("discarding a draft", () => {
  it("closes the exact draft, keeps its history and evidence, and shows none of its content as current", async (t) => {
    const { w, people } = await ready(t);
    const { editor, editor2, reviewer } = people;
    assert.equal((await startDraft(w, editor)).status, 200);
    assert.equal((await saveDraft(w, editor, { ...COST, summary: "DISCARDED-ONLY OVERVIEW" })).status, 200);
    const row = await openRow(w);
    const evidence = await w.db.sourceEvidence.findMany({ where: { listingVersionId: row.id }, orderBy: { id: "asc" } });
    assert.ok(evidence.length > 0 && evidence.every((e) => e.withdrawnAt === null));
    const edits = json(await w.db.listingDraftEdit.findMany({ where: { listingVersionId: row.id }, orderBy: { id: "asc" } }));
    const publicBefore = await publicState(w);

    const open = await page(w, draftPath(), editor);
    assert.match(open.html, /Discard this draft/);
    assert.ok(open.html.includes(`href="${lifecyclePath("discard")}"`));
    const before = await state(w);
    const confirmation = await page(w, lifecyclePath("discard"), editor);
    assert.equal(confirmation.status, 200);
    assert.ok(confirmation.html.includes(`name="draftId" value="${row.id}"`));
    assert.ok(confirmation.html.includes(`name="revision" value="${row.revision}"`));
    assert.match(confirmation.html, /Discarding is final: a discarded draft cannot be reopened/);
    assert.match(confirmation.html, /Nothing is rebased/);
    assert.ok(confirmation.html.includes(`href="${draftPath()}">Cancel and go back to the draft`));
    assert.equal(await state(w), before, "reading the confirmation changes nothing");

    const response = await discard(w, editor);
    assert.equal(response.status, 200);
    assert.match(response.html, /Draft 3 was discarded\. Nothing was published, and participants still see the published version\./);
    assert.equal(await openRow(w), null, "no open draft is left");
    const closed = await w.db.listingVersion.findUnique({ where: { id: row.id } });
    assert.deepEqual([closed.status, closed.revision, closed.publishedAt, closed.lastValidConfirmationAt, closed.reviewedAt, closed.summary], ["DISCARDED", row.revision, null, null, null, "DISCARDED-ONLY OVERVIEW"]);
    const [event] = await w.db.listingLifecycleEvent.findMany();
    assert.deepEqual(
      [event.listingVersionId, event.submissionId, event.action, event.actorId, event.actorPermissionGroup, event.revision, event.reason, event.confirmed, event.occurredAt.toISOString()],
      [row.id, null, "DISCARDED", await accountOf(w, editor), "LISTING_EDITOR", row.revision, DISCARD_REASON, true, w.now().toISOString()],
    );
    // Kept, not deleted: the evidence (now marked as no longer applying), the per-field attribution.
    const kept = await w.db.sourceEvidence.findMany({ where: { listingVersionId: row.id }, orderBy: { id: "asc" } });
    assert.equal(kept.length, evidence.length);
    assert.ok(kept.every((e) => e.withdrawnAt?.toISOString() === w.now().toISOString()));
    assert.equal(json(await w.db.listingDraftEdit.findMany({ where: { listingVersionId: row.id }, orderBy: { id: "asc" } })), edits);
    assert.equal(await publicState(w), publicBefore, "the published version, its evidence and every setting are unchanged");

    // No page presents the discarded content as current: the editor's page, a colleague's, the listing page, the reviewer.
    const pages = [
      (await page(w, draftPath(), editor)).html, (await page(w, draftPath(), editor2)).html,
      (await page(w, `/provider/programs/${ids.programs.canyon}/listing`, editor)).html, (await page(w, reviewPath(), reviewer)).html,
    ];
    for (const html of pages) assert.equal(html.includes("DISCARDED-ONLY OVERVIEW"), false);
    const view = pages[0];
    assert.match(view, /No draft yet/);
    assert.match(view, /Start a draft from version 2/);
    assert.match(view, /Discarded drafts/);
    assert.match(view, /Draft 3<\/strong> · started from version 2/);
    assert.ok(view.includes(DISCARD_REASON));
    assert.match(view, /Nothing from an earlier discarded draft/);
    assert.match(pages[2], /Start a draft for/);
    assert.equal((await review(w, reviewer, row.id)).status, 403, "a draft that was never submitted is not a reviewer's to open");
    // The slot is free.
    assert.equal((await startDraft(w, editor2)).status, 200);
    assert.deepEqual([(await openRow(w)).status, (await openRow(w)).versionNumber], ["DRAFT", 4]);
  });

  it("needs a reason and an explicit confirmation, keeps what was typed, and cancelling changes nothing", async (t) => {
    const { w, people } = await ready(t);
    const { editor } = people;
    assert.equal((await startDraft(w, editor)).status, 200);
    assert.equal((await saveDraft(w, editor, COST)).status, 200);
    const before = await state(w);
    const REASON = /Enter a reason of up to 500 characters on one line\./;
    const CONFIRM = /Confirm that you want to discard this draft\./;
    const cases = [
      ["no confirmation", { confirm: false }, CONFIRM], ["no reason", { reason: null }, REASON], ["a blank reason", { reason: " \t " }, REASON],
      ["a reason of 501 characters", { reason: "y".repeat(501) }, REASON], ["a two-line reason", { reason: "a\r\nb" }, REASON], ["a confirmation that is not yes", { over: { confirm: "1" } }, CONFIRM],
    ];
    for (const [label, args, pattern] of cases) {
      const response = await discard(w, editor, { reason: "Fictional: typed text", ...args });
      assert.equal(response.status, 400, label);
      assert.match(response.html, /There is a problem with this discard/, label);
      assert.match(response.html, /Nothing was discarded/, label);
      assert.match(response.html, pattern, label);
      assert.equal(await state(w), before, `${label}: nothing is written`);
    }
    const typed = await discard(w, editor, { confirm: false, reason: "Fictional: kept for the retry" });
    assert.ok(typed.html.includes('value="Fictional: kept for the retry"'));
    assert.equal((await page(w, draftPath(), editor)).status, 200, "Cancel is the draft page");
    assert.equal(await state(w), before);
    assert.equal((await openRow(w)).status, "DRAFT");
    assert.equal((await discard(w, editor, { reason: "  Fictional: now confirmed  " })).status, 200);
    assert.equal((await w.db.listingLifecycleEvent.findFirst()).reason, "Fictional: now confirmed");
  });

  it("is open only to a currently authorized listing editor, and only for an open draft", async (t) => {
    const { w, people } = await ready(t);
    const { editor, manager, intake, reviewer } = people;
    assert.equal((await startDraft(w, editor)).status, 200);
    assert.equal((await saveDraft(w, editor, COST)).status, 200);
    const before = await state(w);
    for (const [label, actor] of [["manager", manager], ["intake staff", intake], ["reviewer", reviewer], ["administrator", w.admin]]) {
      assert.equal((await page(w, lifecyclePath("discard"), actor)).status, 403, `${label}: confirmation page`);
      assert.equal((await discard(w, actor)).status, 403, label);
    }
    assert.equal((await send(w, lifecyclePath("discard"), undefined, { csrf: "x" })).status, 401);
    assert.equal((await discard(w, editor, { csrf: "forged" })).status, 403);
    assert.equal((await discard(w, editor, { csrf: w.ptoken("draft-withdraw", LOCATION, editor.session) })).status, 403, "a token for another action");
    assert.equal((await discard(w, editor, { csrf: w.ptoken("draft-discard", LOCATION, manager.session) })).status, 403, "a token made for someone else");
    assert.equal((await discard(w, editor, { location: DESERT_LOCATION })).status, 403);
    assert.notEqual((await send(w, lifecyclePath("discard"), editor, { csrf: w.ptoken("draft-discard", LOCATION, editor.session) }, w.outside)).status, 200);
    await grantEditor(w, intake, RIVERBEND);
    assert.equal((await discard(w, intake)).status, 403, "an editor of another program");
    assert.equal(await state(w), before);
    await w.db.accessAssignment.updateMany({ where: { account: { organizationalEmail: editor.email }, permissionGroup: "LISTING_EDITOR" }, data: { status: "SUSPENDED", suspendedAt: w.now(), suspendedById: ids.accounts.administrator, suspensionReason: "Fictional" } });
    assert.ok([401, 403].includes((await discard(w, editor)).status), "authority lost after the page opened");
    assert.equal(await state(w), before);
    await grantEditor(w, manager);
    assert.equal((await discard(w, manager)).status, 200, "an explicit editor assignment, not the manager title, carries the authority");

    // A draft in review can't be discarded: the page and the form both say to withdraw it first.
    const { w: w2, people: p2 } = await ready(t);
    await submitted(w2, p2);
    const locked = await state(w2);
    const page2 = await page(w2, lifecyclePath("discard"), p2.editor);
    assert.match(page2.html, /This draft is in review/);
    assert.ok(page2.html.includes(`href="${lifecyclePath("withdraw")}"`));
    assert.equal(page2.html.includes("Discard draft</button>"), false);
    const refused = await discard(w2, p2.editor);
    assert.equal(refused.status, 409);
    assert.match(refused.html, /Draft 3 was submitted for review after this page was opened\. Withdraw it from review first/);
    assert.equal(await state(w2), locked);
    // Nothing to discard at all.
    const { w: w3, people: p3 } = await ready(t);
    assert.match((await page(w3, lifecyclePath("discard"), p3.editor)).html, /No open draft/);
    const none = await discard(w3, p3.editor, { draftId: NIL, revision: 1 });
    assert.equal(none.status, 409);
    assert.match(none.html, /This listing has no open draft/);
  });

  it("binds the action to the exact draft and revision and explains a stale page", async (t) => {
    const { w, people } = await ready(t);
    const { editor, editor2, reviewer } = people;
    assert.equal((await startDraft(w, editor)).status, 200);
    assert.equal((await saveDraft(w, editor, COST)).status, 200);
    const row = await openRow(w);
    const before = await state(w);
    for (const [label, args, pattern] of [
      ["another draft's ID", { draftId: NIL }, /no longer the open draft for this listing/],
      ["a malformed draft ID", { draftId: "nope" }, /no longer the open draft/], ["no draft ID", { draftId: "" }, /no longer the open draft/],
      ["an old revision", { revision: 1 }, /saved, or returned from review, after this page was opened/],
      ["a later revision", { revision: 9 }, /saved, or returned from review/], ["a malformed revision", { revision: "2x" }, /saved, or returned from review/],
      ["no revision", { revision: "" }, /saved, or returned from review/],
    ]) {
      const response = await discard(w, editor, args);
      assert.equal(response.status, 409, label);
      assert.match(response.html, pattern, label);
      assert.match(response.html, /Nothing was discarded/, label);
      assert.equal(await state(w), before, `${label}: nothing is written`);
    }
    // A colleague saved after the page was opened: the older revision can't throw their work away.
    const stale = { draftId: row.id, revision: row.revision };
    assert.equal((await saveDraft(w, editor2, { summary: "A COLLEAGUE'S WORK" })).status, 200);
    const lost = await discard(w, editor, stale);
    assert.equal(lost.status, 409);
    assert.match(lost.html, /saved, or returned from review, after this page was opened/);
    assert.equal((await openRow(w)).summary, "A COLLEAGUE'S WORK");
    assert.equal(await count(w, "listingLifecycleEvent"), 0);
    // Submitted and returned while the form was open (a revision moved on).
    assert.equal((await submit(w, editor, { groups: ["summary", "recurringCost"] })).status, 200);
    assert.equal((await returnChanges(w, reviewer, row.id)).status, 200);
    assert.equal((await discard(w, editor, stale)).status, 409);
    // Discarded twice from one page.
    const current = { draftId: row.id, revision: (await openRow(w)).revision };
    assert.equal((await discard(w, editor, current)).status, 200);
    const twice = await discard(w, editor2, current);
    assert.equal(twice.status, 409);
    assert.match(twice.html, /Draft 3 was already discarded/);
    assert.equal(await count(w, "listingLifecycleEvent"), 1);
    // Published while the form was open: a fresh draft, submitted and published, answers an old discard form.
    assert.equal((await startDraft(w, editor)).status, 200);
    assert.equal((await saveDraft(w, editor, COST)).status, 200);
    const open = await openRow(w);
    assert.equal((await submit(w, editor)).status, 200);
    assert.equal((await publishChanges(w, reviewer, open.id)).status, 200);
    const published = await discard(w, editor, { draftId: open.id, revision: open.revision });
    assert.equal(published.status, 409);
    assert.match(published.html, /Draft 4 was published after this page was opened, so it can't be discarded/);
  });

  it("starts again from the current published version and transfers no proposal, evidence, approval or confirmation", async (t) => {
    const { w, people } = await ready(t);
    const { editor, editor2, reviewer } = people;
    const base = await publishedRow(w);
    assert.equal((await startDraft(w, editor)).status, 200);
    assert.equal((await saveDraft(w, editor, { ...COST, summary: "OLD PROPOSAL" })).status, 200);
    const oldDigest = await shownSnapshot(w, editor, draftPath());
    assert.equal((await submit(w, editor, { groups: ["summary", "recurringCost"], whole: true })).status, 200);
    const old = await openRow(w);
    assert.equal((await withdraw(w, editor)).status, 200);
    assert.equal((await discard(w, editor)).status, 200);

    assert.equal((await startDraft(w, editor2)).status, 200);
    const fresh = await openRow(w);
    assert.notEqual(fresh.id, old.id);
    assert.deepEqual([fresh.status, fresh.revision, fresh.versionNumber, fresh.baseVersionId], ["DRAFT", 1, old.versionNumber + 1, base.id]);
    assert.deepEqual([fresh.summary, fresh.recurringCostMaxCents], [base.summary, base.recurringCostMaxCents], "the current published values, not the discarded proposal");
    assert.equal(await count(w, "sourceEvidence", { listingVersionId: fresh.id, valueDigest: { not: null } }), 0, "no evidence recorded for the old proposal");
    assert.equal(await count(w, "sourceEvidence", { listingVersionId: fresh.id, withdrawnAt: { not: null } }), 0);
    assert.equal(await count(w, "listingDraftEdit", { listingVersionId: fresh.id }), 0);
    assert.equal(await count(w, "listingSubmission", { listingVersionId: fresh.id }), 0);
    assert.equal(await count(w, "listingLifecycleEvent", { listingVersionId: fresh.id }), 0);
    const closed = await w.db.listingVersion.findUnique({ where: { id: old.id } });
    assert.deepEqual([closed.status, closed.summary], ["DISCARDED", "OLD PROPOSAL"], "the discarded draft is untouched");
    assert.equal((await submissionsOf(w, old.id))[0].outcome, "WITHDRAWN");

    // The same values proposed again need their own evidence, attestation and whole-listing confirmation.
    assert.equal((await saveDraft(w, editor2, COST)).status, 200);
    const noEvidence = await submit(w, editor2, { groups: [] });
    assert.equal(noEvidence.status, 400);
    assert.match(noEvidence.html, /Choose what supports this change/);
    const newDigest = await shownSnapshot(w, editor2, draftPath());
    assert.notEqual(newDigest, oldDigest);
    const oldConfirmation = await submit(w, editor2, { groups: ["recurringCost"], whole: true, snapshot: oldDigest });
    assert.equal(oldConfirmation.status, 400);
    assert.match(oldConfirmation.html, /details shown to you have changed/);
    assert.equal(await count(w, "listingSubmission", { listingVersionId: fresh.id }), 0);
    const viewed = (await page(w, draftPath(), editor2)).html;
    assert.equal(viewed.includes("OLD PROPOSAL"), false);
    assert.match(viewed, /Draft 3<\/strong> · started from version 2/);
    // Submitted on its own terms, it is reviewed and published like any draft, and the old one stays closed.
    assert.equal((await submit(w, editor2, { groups: ["recurringCost"] })).status, 200);
    assert.equal((await publishChanges(w, reviewer, fresh.id)).status, 200);
    assert.equal((await publishedRow(w)).id, fresh.id);
    assert.equal((await w.db.listingVersion.findUnique({ where: { id: old.id } })).status, "DISCARDED");
    assert.equal(await count(w, "listingLifecycleEvent"), 2);
  });

  it("recovers from an obsolete base: withdraw, discard, start again from the current version and publish", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer } = people;
    const row = await submitted(w, people, { over: { ...COST, summary: "OBSOLETE-BASE PROPOSAL" }, groups: ["summary", "recurringCost"] });
    const moved = await moveBase(w);
    // Stuck: it can't be published, and a reviewer can only return it.
    assert.equal((await publishChanges(w, reviewer, row.id)).status, 409);
    // The editor takes it back, sees why it can't go on, and discards it.
    assert.equal((await withdraw(w, editor)).status, 200);
    const stuck = await page(w, draftPath(), editor);
    assert.match(stuck.html, /The published listing has changed since this draft started\.<\/strong> Version 9 is now published/);
    assert.match(stuck.html, /This draft can't go to review as it is/);
    assert.match(stuck.html, /Discard this draft/);
    const blocked = await submit(w, editor, { groups: [] });
    assert.equal(blocked.status, 409);
    assert.match(blocked.html, /published listing changed after this draft started/);
    const confirm = await page(w, lifecyclePath("discard"), editor);
    assert.match(confirm.html, /Discarding it lets you start a new draft from the current published version/);
    assert.equal((await discard(w, editor, { reason: "Fictional: the listing was republished underneath this draft" })).status, 200);
    assert.equal((await w.db.listingVersion.findUnique({ where: { id: row.id } })).status, "DISCARDED");
    assert.equal((await publishedRow(w)).id, moved.id, "discarding did not touch the published version");

    // Start again: from version 9, none of the old proposal.
    assert.equal((await startDraft(w, editor)).status, 200);
    const fresh = await openRow(w);
    assert.deepEqual([fresh.baseVersionId, fresh.versionNumber, fresh.revision, fresh.summary], [moved.id, 10, 1, null]);
    assert.equal((await saveDraft(w, editor, { summary: "A NEW PROPOSAL FROM VERSION 9" })).status, 200);
    assert.equal((await submit(w, editor, { groups: ["summary"] })).status, 200);
    assert.equal((await publishChanges(w, reviewer, fresh.id)).status, 200);
    const live = await publishedRow(w);
    assert.deepEqual([live.id, live.summary], [fresh.id, "A NEW PROPOSAL FROM VERSION 9"]);
    assert.equal((await w.db.listingVersion.findUnique({ where: { id: moved.id } })).status, "SUPERSEDED");
    assert.equal((await w.db.listingVersion.findUnique({ where: { id: row.id } })).status, "DISCARDED");
  });

  it("keeps every submission, decision, withdrawal and discard in the record through a longer history", async (t) => {
    const { w, people } = await ready(t);
    const { editor, editor2, reviewer } = people;
    const row = await submitted(w, people, { over: { ...COST, summary: "LONG HISTORY OVERVIEW" }, groups: ["summary", "recurringCost"] });
    assert.equal((await withdraw(w, editor, { reason: "Fictional: first withdrawal" })).status, 200);
    assert.equal((await submit(w, editor, { groups: [] })).status, 200);
    assert.equal((await returnChanges(w, reviewer, row.id, { reason: "Fictional: reviewer asks for more" })).status, 200);
    assert.equal((await submit(w, editor, { groups: [] })).status, 200);
    assert.equal((await withdraw(w, editor2, { reason: "Fictional: second withdrawal" })).status, 200);
    const draft = await openRow(w);
    const evidence = await count(w, "sourceEvidence", { listingVersionId: draft.id });
    const edits = await count(w, "listingDraftEdit", { listingVersionId: draft.id });

    const history = (await page(w, draftPath(), editor)).html;
    for (const text of ["Fictional: first withdrawal", "Fictional: reviewer asks for more", "Fictional: second withdrawal"]) assert.ok(history.includes(text), text);
    assert.equal((await discard(w, editor2)).status, 200);

    const submissions = await submissionsOf(w, row.id);
    assert.deepEqual(submissions.map((s) => [s.submittedRevision, s.outcome]), [[2, "WITHDRAWN"], [3, "CHANGES_REQUESTED"], [4, "WITHDRAWN"]]);
    const events = await w.db.listingLifecycleEvent.findMany({ where: { listingVersionId: row.id }, orderBy: { revision: "asc" } });
    assert.deepEqual(events.map((e) => [e.action, e.revision, e.reason]), [["WITHDRAWN", 2, "Fictional: first withdrawal"], ["WITHDRAWN", 4, "Fictional: second withdrawal"], ["DISCARDED", 5, DISCARD_REASON]]);
    assert.deepEqual(events.map((e) => e.actorId), [await accountOf(w, editor), await accountOf(w, editor2), await accountOf(w, editor2)]);
    assert.equal(await count(w, "sourceEvidence", { listingVersionId: row.id }), evidence, "no evidence was deleted");
    assert.equal(await count(w, "listingDraftEdit", { listingVersionId: row.id }), edits);
    assert.equal(await count(w, "listingReviewCheck"), 0);
    const closed = await w.db.listingVersion.findUnique({ where: { id: row.id } });
    assert.deepEqual([closed.status, closed.revision], ["DISCARDED", 5]);
    // The reviewer's record of it keeps the history and shows no content.
    const detail = await review(w, reviewer, row.id);
    assert.equal(detail.status, 200);
    assert.match(detail.html, /This draft was discarded/);
    assert.match(detail.html, /Changes requested/);
    assert.ok(detail.html.includes("Fictional: reviewer asks for more") && detail.html.includes("Fictional: second withdrawal"));
    assert.equal(detail.html.includes("LONG HISTORY OVERVIEW"), false);
    const after = (await page(w, draftPath(), editor)).html;
    assert.match(after, /Discarded drafts/);
    assert.match(after, /It had been submitted 3 times/);
    assert.equal(after.includes("LONG HISTORY OVERVIEW"), false);
  });
});

describe("competing actions", () => {
  const settled = async (w, versionId) => ({
    version: await w.db.listingVersion.findUnique({ where: { id: versionId } }),
    submissions: await submissionsOf(w, versionId),
    events: await w.db.listingLifecycleEvent.findMany({ where: { listingVersionId: versionId }, orderBy: { revision: "asc" } }),
    checks: await count(w, "listingReviewCheck"),
    published: await count(w, "listingVersion", { programLocationId: LOCATION, status: "PUBLISHED" }),
    open: await count(w, "listingVersion", { programLocationId: LOCATION, status: { in: ["DRAFT", "IN_REVIEW"] } }),
  });

  it("lets a withdrawal and a publication of the same submission produce one outcome", async (t) => {
    const { w, people } = await ready(t);
    const row = await submitted(w, people);
    const [a, b] = await Promise.all([withdraw(w, people.editor), publishChanges(w, people.reviewer, row.id)]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    const s = await settled(w, row.id);
    assert.equal(s.published, 1);
    if (a.status === 200) {
      assert.deepEqual([s.version.status, s.version.revision, s.submissions[0].outcome, s.events.length, s.checks, s.open], ["DRAFT", 3, "WITHDRAWN", 1, 0, 1]);
      assert.notEqual((await publishedRow(w)).id, row.id);
      assert.match(b.html, /The editor withdrew these changes from review/);
    } else {
      assert.deepEqual([s.version.status, s.submissions[0].outcome, s.events.length, s.checks, s.open], ["PUBLISHED", "PUBLISHED", 0, 6, 0]);
      assert.equal((await publishedRow(w)).id, row.id);
      assert.match(a.html, /was published after this page was opened/);
    }
  });

  it("lets a withdrawal and a request for changes on the same submission produce one outcome", async (t) => {
    const { w, people } = await ready(t);
    const row = await submitted(w, people);
    const [a, b] = await Promise.all([withdraw(w, people.editor), returnChanges(w, people.reviewer, row.id)]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    const s = await settled(w, row.id);
    assert.deepEqual([s.version.status, s.version.revision, s.open, s.published], ["DRAFT", 3, 1, 1], "returned to editing exactly once, at the next revision");
    assert.equal(s.submissions.length, 1);
    if (a.status === 200) assert.deepEqual([s.submissions[0].outcome, s.events.length], ["WITHDRAWN", 1]);
    else assert.deepEqual([s.submissions[0].outcome, s.events.length], ["CHANGES_REQUESTED", 0]);
  });

  it("lets two editors withdrawing the same submission produce one withdrawal", async (t) => {
    const { w, people } = await ready(t);
    const row = await submitted(w, people);
    const results = await Promise.all([withdraw(w, people.editor), withdraw(w, people.editor2)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const s = await settled(w, row.id);
    assert.deepEqual([s.version.revision, s.events.length, s.submissions[0].outcome], [3, 1, "WITHDRAWN"], "one revision step, one record");
    assert.match(results.find((r) => r.status === 409).html, /already withdrawn|submitted again, or changed/);
  });

  it("lets a discard and a save of the same draft produce one outcome", async (t) => {
    const { w, people } = await ready(t);
    assert.equal((await startDraft(w, people.editor)).status, 200);
    assert.equal((await saveDraft(w, people.editor, COST)).status, 200);
    const row = await openRow(w);
    const [a, b] = await Promise.all([discard(w, people.editor), saveDraft(w, people.editor2, { summary: "RACING SAVE" })]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    const s = await settled(w, row.id);
    if (a.status === 200) {
      assert.deepEqual([s.version.status, s.version.summary, s.events.length, s.open], ["DISCARDED", row.summary, 1, 0], "the refused save wrote nothing to the closed draft");
    } else {
      assert.deepEqual([s.version.status, s.version.summary, s.version.revision, s.events.length, s.open], ["DRAFT", "RACING SAVE", 3, 0, 1]);
    }
  });

  it("lets a discard and a submission of the same draft produce one outcome", async (t) => {
    const { w, people } = await ready(t);
    assert.equal((await startDraft(w, people.editor)).status, 200);
    assert.equal((await saveDraft(w, people.editor, COST)).status, 200);
    const row = await openRow(w);
    const [a, b] = await Promise.all([discard(w, people.editor), submit(w, people.editor2)]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    const s = await settled(w, row.id);
    if (a.status === 200) assert.deepEqual([s.version.status, s.submissions.length, s.events.length, s.open], ["DISCARDED", 0, 1, 0]);
    else assert.deepEqual([s.version.status, s.submissions.length, s.events.length, s.open], ["IN_REVIEW", 1, 0, 1]);
  });

  it("lets two editors discarding the same draft produce one discard", async (t) => {
    const { w, people } = await ready(t);
    assert.equal((await startDraft(w, people.editor)).status, 200);
    const row = await openRow(w);
    const results = await Promise.all([discard(w, people.editor), discard(w, people.editor2)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const s = await settled(w, row.id);
    assert.deepEqual([s.version.status, s.events.length, s.open], ["DISCARDED", 1, 0]);
  });

  it("refuses a discard racing a withdrawal of a draft in review, and withdraws it", async (t) => {
    const { w, people } = await ready(t);
    const row = await submitted(w, people);
    const [a, b] = await Promise.all([withdraw(w, people.editor), discard(w, people.editor2)]);
    assert.deepEqual([a.status, b.status], [200, 409], "a draft in review can't be discarded, whichever runs first");
    const s = await settled(w, row.id);
    assert.deepEqual([s.version.status, s.version.revision, s.events.map((e) => e.action), s.open], ["DRAFT", 3, ["WITHDRAWN"], 1]);
  });

  it("leaves nothing partial when the last write of an action fails", async (t) => {
    const { w, people } = await ready(t);
    const { editor } = people;
    const row = await submitted(w, people);
    // A withdrawal records its event and returns the draft before it marks the submission: a failure there undoes all of it.
    let restore = await failing(w, "listing_submissions", "NEW.outcome = 'WITHDRAWN'");
    const before = await state(w);
    assert.ok((await withdraw(w, editor)).status >= 500);
    assert.equal(await state(w), before, "no event, no returned draft, no withdrawn submission");
    await restore();
    assert.equal((await withdraw(w, editor)).status, 200, "the same action then succeeds");
    // A discard records its event and closes the draft before it withdraws the evidence: a failure there undoes both.
    restore = await failing(w, "source_evidence", "NEW.withdrawn_at IS NOT NULL");
    const draft = await openRow(w);
    assert.equal(draft.id, row.id);
    const mid = await state(w);
    assert.ok((await discard(w, editor)).status >= 500);
    assert.equal(await state(w), mid, "no discard event, no closed draft, no withdrawn evidence");
    assert.equal((await openRow(w)).status, "DRAFT");
    await restore();
    assert.equal((await discard(w, editor)).status, 200);
    assert.deepEqual((await w.db.listingLifecycleEvent.findMany({ orderBy: { revision: "asc" } })).map((e) => e.action), ["WITHDRAWN", "DISCARDED"]);
  });
});

describe("public isolation", () => {
  it("shows participants only the published version through every step of the lifecycle", async (t) => {
    const { w, people } = await ready(t);
    const { editor, reviewer } = people;
    const catalog = createDatabaseCatalog(async () => w.db, { clock: () => w.now() });
    const pub = await startTestServer({ catalog });
    t.after(pub.close);
    const places = Object.values(ids.programLocations);
    const view = async () => json({
      listed: await catalog.listPublished(),
      profiles: await Promise.all(places.map((id) => catalog.getProfile(id))),
      pages: await Promise.all(places.map(async (id) => (await fetch(`${pub.baseUrl}/programs/${id}`)).text())),
      results: await (await fetch(`${pub.baseUrl}/search`, { method: "POST", body: new URLSearchParams({ place: "86442", radius: "50", intent: "apply" }) })).text(),
      compare: await (await fetch(`${pub.baseUrl}/compare`, { method: "POST", body: new URLSearchParams({ comparison: places.slice(0, 2).join(",") }) })).text(),
    });
    const initial = await view();
    const unchanged = async (label) => assert.equal(await view(), initial, label);
    assert.equal((await startDraft(w, editor)).status, 200);
    assert.equal((await saveDraft(w, editor, { ...COST, summary: "LIFECYCLE-ONLY OVERVIEW", publicPhone: "928-555-0198" })).status, 200);
    await unchanged("a draft is invisible");
    assert.equal((await submit(w, editor, { groups: ["summary", "publicPhone", "recurringCost"] })).status, 200);
    await unchanged("a submission is invisible");
    assert.equal((await withdraw(w, editor)).status, 200);
    await unchanged("a withdrawn draft is invisible");
    assert.equal((await submit(w, editor, { groups: [] })).status, 200);
    await unchanged("a resubmission is invisible");
    const id = (await openRow(w)).id;
    assert.equal((await returnChanges(w, reviewer, id)).status, 200);
    assert.equal((await discard(w, editor)).status, 200);
    await unchanged("a discarded draft is invisible");
    assert.equal((await startDraft(w, editor)).status, 200);
    await unchanged("a new draft is invisible");
    assert.equal((await discard(w, editor)).status, 200);
    await unchanged("a second discard is invisible");
    const text = await view();
    for (const hidden of ["LIFECYCLE-ONLY", "928-555-0198"]) assert.equal(text.includes(hidden), false, `${hidden} never reaches participants`);
    assert.equal(await count(w, "listingVersion", { programLocationId: LOCATION, status: "PUBLISHED" }), 1);
    assert.equal((await publishedRow(w)).lastValidConfirmationAt.toISOString(), BASE_CONFIRMED.toISOString());
  });
});
