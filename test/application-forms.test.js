import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { answerDescription, compareQuestions, contentDigest, parseQuestion } from "../src/provider/application-forms.js";
import { web } from "./enrollment-fixture.js";
import { page, plain, reviewTeam, grantEditor } from "./provider-review-fixture.js";
import {
  CANYON, DESERT, DESERT_LOCATION, LOCATION, QUESTIONS, RIVERBEND, RIVERBEND_LOCATION, addQuestion, assertStatus, formPath, formState, moveQuestion, openForm,
  pendingOf, publishForm, publishedForm, questionsOf, removeQuestion, returnForm, reviewPath, saveQuestion, shownDigest, startForm, submitForm, submittedFirstForm,
} from "./application-forms-fixture.js";

// Provider application forms (PRD section 11, AC12, wireframes 13 and 15) in the fictional enrollment demo: a listing
// editor for Canyon Path Residence drafts and submits the location's form, and a designated reviewer who didn't work on
// it publishes it or returns it. PGlite through Prisma and the real migrations: ONE connection, so simultaneous requests
// are serialized by this engine, not raced between connections. Everything is fictional.

const notice = (html) => /<p class="notice" role="status"[^>]*>([^<]*)<\/p>/.exec(html)?.[1] ?? "";

describe("question rules (units)", () => {
  it("accepts the four controlled types with only their own settings", () => {
    assert.deepEqual(parseQuestion(QUESTIONS.text).values, {
      questionType: "SHORT_TEXT", prompt: QUESTIONS.text.prompt, helpText: "A city name is enough.", required: true, choices: [], numberMin: null, numberMax: null, numberUnit: null,
    });
    assert.deepEqual(parseQuestion(QUESTIONS.choice).values.choices, ["Within 2 weeks", "Within a month", "Not sure yet"]);
    assert.equal(parseQuestion(QUESTIONS.yesno).values.required, false);
    assert.deepEqual(parseQuestion(QUESTIONS.number).values, {
      questionType: "NUMBER", prompt: QUESTIONS.number.prompt, helpText: null, required: false, choices: [], numberMin: 1, numberMax: 52, numberUnit: "weeks",
    });
    assert.equal(answerDescription(parseQuestion(QUESTIONS.number).values), "A whole number from 1 to 52 (weeks)");
    assert.equal(answerDescription(parseQuestion(QUESTIONS.yesno).values), "One of: Yes, No, Unsure");
  });
  it("refuses other types, blank or multi-line text, bad choices and bad numbers, and never drops another type's settings", () => {
    const bad = (over, field) => assert.ok(parseQuestion({ ...QUESTIONS.text, ...over }).errors[field], JSON.stringify(over));
    bad({ type: "LONG_TEXT" }, "type");
    bad({ type: "<script>" }, "type");
    bad({ prompt: "   " }, "prompt");
    bad({ prompt: "x".repeat(201) }, "prompt");
    bad({ prompt: "Two\nlines" }, "prompt");
    bad({ help: "x".repeat(301) }, "help");
    bad({ choices: "Yes\nNo" }, "choices"); // choices on a short-text question
    bad({ numberMax: "5" }, "numberMax"); // a number setting on a short-text question
    const choice = (choices) => parseQuestion({ ...QUESTIONS.choice, choices }).errors.choices;
    assert.ok(choice("Only one"));
    assert.ok(choice(Array.from({ length: 11 }, (_, i) => `Choice ${i}`).join("\n")));
    assert.ok(choice("Same\nsame"));
    assert.ok(choice(`Fine\n${"x".repeat(101)}`));
    assert.equal(choice("  A  \n\n B \n"), undefined, "blank lines are ignored and choices are trimmed");
    const number = (over) => parseQuestion({ ...QUESTIONS.number, ...over }).errors;
    assert.ok(number({ numberMin: "-1" }).numberMin);
    assert.ok(number({ numberMin: "1.5" }).numberMin);
    assert.ok(number({ numberMax: "1000001" }).numberMax);
    assert.ok(number({ numberMin: "10", numberMax: "2" }).numberMax);
    assert.deepEqual(number({ numberMin: "", numberMax: "", numberUnit: "" }), {});
    assert.equal(parseQuestion({ ...QUESTIONS.text, prompt: ["a", "b"] }).errors.prompt, "Enter a single value.");
  });
  it("binds the content digest to the version, revision, order and every setting", () => {
    const q = (key, position, over = {}) => ({ questionKey: key, position, ...parseQuestion({ ...QUESTIONS.text, ...over }).values });
    const version = { id: "v1", revision: 3 };
    const questions = [q("a", 1), q("b", 2, { prompt: "Second?" })];
    const digest = contentDigest(version, questions);
    assert.match(digest, /^[0-9a-f]{64}$/);
    assert.equal(contentDigest(version, [...questions].reverse()), digest, "order comes from position, not array order");
    assert.notEqual(contentDigest({ ...version, revision: 4 }, questions), digest);
    assert.notEqual(contentDigest({ ...version, id: "v2" }, questions), digest);
    assert.notEqual(contentDigest(version, [q("a", 2), q("b", 1, { prompt: "Second?" })]), digest);
    assert.notEqual(contentDigest(version, [q("a", 1, { required: "" }), questions[1]]), digest);
  });
  it("compares a draft with the version it replaces by question identity", () => {
    const q = (key, prompt) => ({ questionKey: key, ...parseQuestion({ ...QUESTIONS.text, prompt }).values });
    const { rows, removed } = compareQuestions([q("a", "A?"), q("b", "B?"), q("c", "C?")], [q("b", "B?"), q("a", "A changed?"), q("d", "D?")]);
    assert.deepEqual(rows.map((r) => r.change), ["moved", "changed", "new"]);
    assert.deepEqual(removed.map((r) => r.questionKey), ["c"]);
  });
});

describe("application forms (service and HTTP)", () => {
  it("lets a listing editor build a first form with the four types, then edit, move and remove questions at the current revision", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const listing = await page(w, `/provider/programs/${CANYON}/listing`, people.editor);
    assert.match(listing.html, /No application form is published\./);
    assert.match(listing.html, new RegExp(`href="${formPath()}"`));

    const started = await startForm(w, people.editor);
    assertStatus(started, 200, "start");
    assert.match(notice(started.html), /Draft 1 of the application form started\. It has no questions yet and is not published\./);
    for (const q of Object.values(QUESTIONS)) assertStatus(await addQuestion(w, people.editor, q), 200, "add");
    const draft = await openForm(w);
    assert.equal(draft.status, "DRAFT");
    assert.equal(draft.revision, 5);
    let questions = await questionsOf(w, draft.id);
    assert.deepEqual(questions.map((q) => q.questionType), ["SHORT_TEXT", "SINGLE_CHOICE", "YES_NO_UNSURE", "NUMBER"]);
    assert.ok(questions.every((q) => q.sensitive === false));

    // A page opened at an earlier revision writes nothing.
    const before = await formState(w);
    const stale = await addQuestion(w, people.editor2, QUESTIONS.text, { revision: 4 });
    assertStatus(stale, 409, "stale add");
    assert.match(stale.html, /Someone saved this form after you opened it/);
    assert.equal(await formState(w), before);

    // Invalid entries are refused with what was typed kept, and nothing written.
    const invalid = await addQuestion(w, people.editor, { ...QUESTIONS.choice, choices: "Only one", prompt: "Kept prompt?" });
    assertStatus(invalid, 400, "invalid add");
    assert.match(invalid.html, /Enter 2 to 10 choices, one per line\./);
    assert.match(invalid.html, /value="Kept prompt\?"/);
    assert.equal(await formState(w), before);

    // A second editor edits question 2, moves question 4 up and removes question 1; both are recorded as authors.
    assertStatus(await saveQuestion(w, people.editor2, questions[1].id, { ...QUESTIONS.choice, required: "" }), 200, "save");
    assertStatus(await moveQuestion(w, people.editor2, questions[3].id, "up"), 200, "move");
    assertStatus(await removeQuestion(w, people.editor2, questions[0].id), 200, "remove");
    questions = await questionsOf(w, draft.id);
    assert.deepEqual(questions.map((q) => [q.position, q.questionType, q.required]), [[1, "SINGLE_CHOICE", false], [2, "NUMBER", false], [3, "YES_NO_UNSURE", false]]);
    const authors = await w.db.applicationFormAuthor.findMany({ where: { formVersionId: draft.id }, include: { account: true } });
    assert.deepEqual(authors.map((a) => a.account.displayName).sort(), ["Fictional Editor One", "Fictional Editor Two"]);

    // Question text is plain text, escaped wherever it is shown.
    assertStatus(await addQuestion(w, people.editor, { ...QUESTIONS.text, prompt: "<b>Bold</b> & <script>alert(1)</script>?" }), 200, "escaped add");
    const raw = (await w.get(w.inside, formPath(), people.editor.session).then((r) => r.text()));
    assert.ok(!raw.includes("<script>alert(1)</script>"));
    assert.ok(raw.includes("&lt;b&gt;Bold&lt;/b&gt;"));
  });

  it("denies other programs, other roles and other locations on every read and write, and writes nothing", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    assertStatus(await startForm(w, people.editor), 200, "start");
    assertStatus(await addQuestion(w, people.editor, QUESTIONS.text), 200, "add");
    const draft = await openForm(w);
    const [question] = await questionsOf(w, draft.id);
    const before = await formState(w);
    const desertBefore = await formState(w, DESERT_LOCATION);

    // A Canyon Path editor has no role for Desert Crossing: its form pages and actions are refused like any closed record.
    assert.equal((await page(w, formPath(DESERT, DESERT_LOCATION), people.editor)).status, 403);
    assert.equal((await startForm(w, people.editor, { program: DESERT, location: DESERT_LOCATION, base: "none" })).status, 403);
    // A Canyon Path URL naming another program's location, or a question or version of another location, is refused too.
    assert.equal((await page(w, formPath(CANYON, DESERT_LOCATION), people.editor)).status, 403);
    assert.equal((await startForm(w, people.editor, { program: CANYON, location: DESERT_LOCATION, base: "none" })).status, 403);
    assert.equal((await page(w, `${formPath(CANYON, LOCATION)}/versions/${draft.id}`, people.editor)).status, 200);
    assert.equal((await page(w, `${formPath(DESERT, DESERT_LOCATION)}/versions/${draft.id}`, people.editor)).status, 403);
    assert.equal((await addQuestion(w, people.editor, QUESTIONS.text, { program: DESERT, location: DESERT_LOCATION, formId: draft.id, revision: draft.revision })).status, 403);

    // Manager and intake roles alone confer nothing; neither does the reviewer role on the editor's pages, nor the editor
    // role on the reviewer's pages.
    for (const person of [people.manager, people.intake, people.reviewer]) {
      assert.equal((await page(w, formPath(), person)).status, 403, person.email);
      assert.equal((await addQuestion(w, person, QUESTIONS.text)).status, 403, person.email);
      assert.equal((await saveQuestion(w, person, question.id, QUESTIONS.yesno)).status, 403, person.email);
      assert.equal((await submitForm(w, person, { digest: "0".repeat(64) })).status, 403, person.email);
    }
    assert.equal((await page(w, reviewPath(), people.editor)).status, 403);
    // A reviewer can't read a draft nobody has submitted.
    assert.equal((await page(w, reviewPath(draft.id), people.reviewer)).status, 403);
    // A form token for another location doesn't carry over.
    const crossToken = await w.post(w.inside, `${formPath()}/questions`, people.editor.session, {
      csrf: w.ptoken("form-add", DESERT_LOCATION, people.editor.session), formId: draft.id, revision: String(draft.revision), ...QUESTIONS.text,
    });
    assert.equal(crossToken.status, 403);
    assert.equal(await formState(w), before);
    assert.equal(await formState(w, DESERT_LOCATION), desertBefore);
  });

  it("offers no form for a reviewed research listing", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    await grantEditor(w, people.editor, RIVERBEND);
    const shown = await page(w, formPath(RIVERBEND, RIVERBEND_LOCATION), people.editor);
    assert.equal(shown.status, 200);
    assert.match(shown.html, /This is a reviewed research listing\./);
    assert.doesNotMatch(shown.html, /Start the first application form/);
    const refused = await startForm(w, people.editor, { program: RIVERBEND, location: RIVERBEND_LOCATION, base: "none" });
    assertStatus(refused, 409, "research start");
    assert.equal(await openForm(w, RIVERBEND_LOCATION), null);
  });

  it("refuses a reviewer who submitted or authored the version, even one who also holds an editor role", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    // reviewer2 is also a Canyon Path listing editor (an explicit combination of roles) and works on the form.
    await grantEditor(w, people.reviewer2);
    assertStatus(await startForm(w, people.editor), 200, "start");
    assertStatus(await addQuestion(w, people.editor, QUESTIONS.text), 200, "add");
    assertStatus(await addQuestion(w, people.reviewer2, QUESTIONS.yesno), 200, "add by reviewer2");
    assertStatus(await submitForm(w, people.editor), 200, "submit");
    const version = await openForm(w);
    assert.equal(version.status, "IN_REVIEW");

    // The author-reviewer can read it, is told why they can't decide, and is refused on both decisions.
    const shown = await page(w, reviewPath(version.id), people.reviewer2);
    assert.equal(shown.status, 200);
    assert.match(shown.html, /You worked on this form version/);
    assert.doesNotMatch(shown.html, /Publish version 1<\/button>/);
    const before = await formState(w);
    const publish = await publishForm(w, people.reviewer2, version.id);
    assertStatus(publish, 409, "author publish");
    assert.match(publish.html, /An author cannot approve their own form/);
    assertStatus(await returnForm(w, people.reviewer2, version.id), 409, "author return");
    assert.equal(await formState(w), before);

    // The database refuses the same decision even if a code path skipped the service.
    const pending = await pendingOf(w, version.id);
    await assert.rejects(w.db.$transaction(async (tx) => {
      await tx.applicationFormVersion.update({ where: { id: version.id }, data: { status: "PUBLISHED", publishedById: (await tx.applicationFormAuthor.findFirst({ where: { formVersionId: version.id, account: { organizationalEmail: people.reviewer2.email } } })).accountId, publishedAt: w.now() } });
    }), /neither submitted nor authored/);
    await assert.rejects(w.db.applicationFormSubmission.update({ where: { id: pending.id }, data: { outcome: "RETURNED", decidedById: pending.submittedById, decidedAt: w.now(), decisionReason: "Fictional" } }), /independent_check|author/);
    assert.equal(await formState(w), before);

    // An independent reviewer publishes it.
    assertStatus(await publishForm(w, people.reviewer, version.id), 200, "independent publish");
    assert.equal((await publishedForm(w)).id, version.id);
  });

  it("refuses a reviewer who only submitted the version, without changing any question", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    assertStatus(await startForm(w, people.editor), 200, "start");
    assertStatus(await addQuestion(w, people.editor, QUESTIONS.yesno), 200, "add");
    // reviewer2 gains an editor role after the questions were written, and only submits.
    await grantEditor(w, people.reviewer2);
    assertStatus(await submitForm(w, people.reviewer2), 200, "submit by reviewer2");
    const version = await openForm(w);
    assert.equal(await w.db.applicationFormAuthor.count({ where: { formVersionId: version.id, account: { organizationalEmail: people.reviewer2.email } } }), 0);
    const before = await formState(w);
    const refused = await publishForm(w, people.reviewer2, version.id);
    assertStatus(refused, 409, "submitter publish");
    assert.match(refused.html, /You submitted this form/);
    assertStatus(await returnForm(w, people.reviewer2, version.id), 409, "submitter return");
    assert.equal(await formState(w), before);
    assertStatus(await returnForm(w, people.reviewer, version.id), 200, "independent return");
  });

  it("refuses stale and duplicate decisions, and unconfirmed checks, writing nothing", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const version = await submittedFirstForm(w, people);
    const first = await pendingOf(w, version.id);
    const firstDigest = first.contentDigest;
    const reviewPage = await page(w, reviewPath(version.id), people.reviewer);
    assert.match(reviewPage.html, /Questions exactly as submitted/);
    assert.equal(await shownDigest(w, people.reviewer, reviewPath(version.id)), firstDigest);

    // Missing checks: refused, nothing written, the page names each one.
    let before = await formState(w);
    const unchecked = await publishForm(w, people.reviewer, version.id, { check_NOT_SENSITIVE: undefined });
    assertStatus(unchecked, 400, "unchecked");
    assert.match(unchecked.html, /Confirm that no question asks for sensitive information/);
    assert.doesNotMatch(unchecked.html, /Confirm that you read every question/);
    // A blank reason is refused too.
    assertStatus(await returnForm(w, people.reviewer, version.id, { reason: "  " }), 400, "blank reason");
    // A digest that is not exactly the submitted questions is refused.
    assertStatus(await publishForm(w, people.reviewer, version.id, { digest: "a".repeat(64) }), 409, "wrong digest");
    assert.equal(await formState(w), before);

    // reviewer2 returns it; the editor changes it and submits again. The first reviewer's old page is now stale.
    assertStatus(await returnForm(w, people.reviewer2, version.id), 200, "return");
    const returned = await openForm(w);
    assert.equal(returned.status, "DRAFT");
    assert.equal(returned.revision, first.submittedRevision + 1);
    const editorPage = await page(w, formPath(), people.editor);
    assert.match(editorPage.html, /A reviewer returned this draft/);
    assert.match(editorPage.html, /Fictional: please make question 2 optional/);
    const [, choice] = await questionsOf(w, version.id);
    assertStatus(await saveQuestion(w, people.editor, choice.id, { ...QUESTIONS.choice, required: "" }), 200, "edit after return");
    assertStatus(await submitForm(w, people.editor), 200, "resubmit");
    const second = await pendingOf(w, version.id);
    assert.notEqual(second.id, first.id);

    before = await formState(w);
    const old = { submission: first.id, revision: String(first.submittedRevision), digest: firstDigest };
    const stale = await publishForm(w, people.reviewer, version.id, old);
    assertStatus(stale, 409, "stale publish");
    assert.match(stale.html, /submitted again after your page was loaded/);
    assertStatus(await returnForm(w, people.reviewer, version.id, old), 409, "stale return");
    // The current submission with the earlier questions' digest is refused as well.
    assertStatus(await publishForm(w, people.reviewer, version.id, { digest: firstDigest }), 409, "old digest");
    assert.equal(await formState(w), before);

    // Publish once; the same decision again, or a return after it, changes nothing.
    const fields = { submission: second.id, revision: String(second.submittedRevision), digest: second.contentDigest };
    assertStatus(await publishForm(w, people.reviewer, version.id, fields), 200, "publish");
    before = await formState(w);
    const duplicate = await publishForm(w, people.reviewer, version.id, fields);
    assertStatus(duplicate, 409, "duplicate publish");
    assert.match(duplicate.html, /already decided/);
    assertStatus(await publishForm(w, people.reviewer2, version.id, fields), 409, "second reviewer publish");
    assertStatus(await returnForm(w, people.reviewer2, version.id, fields), 409, "return after publish");
    assert.equal(await formState(w), before);
    const decided = await w.db.applicationFormSubmission.findMany({ where: { formVersionId: version.id }, orderBy: { submittedRevision: "asc" } });
    assert.deepEqual(decided.map((s) => s.outcome), ["RETURNED", "PUBLISHED"]);
    assert.deepEqual(decided[1].confirmedChecks, ["EXACT_QUESTIONS", "NOT_SENSITIVE", "HOUSING_PURPOSE"]);
    assert.equal(decided[1].reviewedDigest, decided[1].contentDigest);
  });

  it("clears publication checks from an old tab after the form was returned, edited and resubmitted, and needs fresh confirmation", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const checkedBoxes = (html) => [...html.matchAll(/<input class="checkbox" type="checkbox" id="check_([A-Z_]+)"[^>]*\bchecked\b/g)].map((m) => m[1]);
    const version = await submittedFirstForm(w, people);
    const first = await pendingOf(w, version.id);
    // The reviewer's tab, loaded now, carries the first submission's ID, revision and digest.
    const oldTab = { submission: first.id, revision: String(first.submittedRevision), digest: first.contentDigest };
    assert.equal(await shownDigest(w, people.reviewer, reviewPath(version.id)), first.contentDigest);

    // Meanwhile reviewer2 returns it, and the editor rewrites question 1 and submits again.
    assertStatus(await returnForm(w, people.reviewer2, version.id), 200, "return");
    const [text] = await questionsOf(w, version.id);
    const rewritten = "Which Arizona city do you plan to live in after release? (fictional)";
    assertStatus(await saveQuestion(w, people.editor, text.id, { ...QUESTIONS.text, prompt: rewritten }), 200, "edit after return");
    assertStatus(await submitForm(w, people.editor), 200, "resubmit");
    const second = await pendingOf(w, version.id);
    assert.notEqual(second.contentDigest, first.contentDigest);

    // Publishing from the old tab with every box checked: refused, nothing written, and the page shows the new questions
    // with every check empty.
    let before = await formState(w);
    const stale = await publishForm(w, people.reviewer, version.id, oldTab);
    assertStatus(stale, 409, "old-tab publish");
    assert.match(stale.html, /submitted again after your page was loaded/);
    assert.ok(stale.html.includes(rewritten), "the refusal shows the resubmitted questions");
    assert.deepEqual(checkedBoxes(stale.html), [], "no check is carried to the newer submission");
    assert.match(stale.html, /id="checks-cleared"/);
    assert.ok(stale.html.includes(`name="submission" value="${second.id}"`));
    assert.ok(stale.html.includes(`name="digest" value="${second.contentDigest}"`));
    assert.equal(await formState(w), before);

    // Publishing again from that page (fields for the new submission, boxes as shown: none) needs every check confirmed.
    const current = { submission: second.id, revision: String(second.submittedRevision), digest: second.contentDigest };
    const unconfirmed = await publishForm(w, people.reviewer, version.id, { ...current, check_EXACT_QUESTIONS: undefined, check_NOT_SENSITIVE: undefined, check_HOUSING_PURPOSE: undefined });
    assertStatus(unconfirmed, 400, "publish with no checks");
    assert.match(unconfirmed.html, /Confirm that you read every question/);
    assert.match(unconfirmed.html, /Confirm that no question asks for sensitive information/);
    assert.deepEqual(checkedBoxes(unconfirmed.html), []);
    assert.equal(await formState(w), before);

    // A validation error for the same submission and questions keeps what the reviewer checked, and says nothing was cleared.
    const partial = await publishForm(w, people.reviewer, version.id, { ...current, check_NOT_SENSITIVE: undefined });
    assertStatus(partial, 400, "publish with one check missing");
    assert.deepEqual(checkedBoxes(partial.html), ["EXACT_QUESTIONS", "HOUSING_PURPOSE"]);
    assert.doesNotMatch(partial.html, /id="checks-cleared"/);
    assert.equal(await formState(w), before);

    // Fresh confirmation of all three publishes the resubmitted questions.
    assertStatus(await publishForm(w, people.reviewer, version.id, current), 200, "publish");
    const decided = await w.db.applicationFormSubmission.findUnique({ where: { id: second.id } });
    assert.equal(decided.outcome, "PUBLISHED");
    assert.equal(decided.reviewedDigest, second.contentDigest);
    assert.equal((await questionsOf(w, version.id))[0].prompt, rewritten);
  });

  it("describes form drafting and review accurately on the provider overview, without implying participants can apply", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const overview = await page(w, `/provider/programs/${CANYON}`, people.editor);
    assertStatus(overview, 200, "overview");
    const text = plain(overview.html);
    assert.match(text, /Listing editors can draft each location's application form/);
    assert.match(text, /designated reviewer who didn't work on it can publish it/);
    assert.match(text, /Participants can't fill out or send applications yet/);
    assert.doesNotMatch(text, /Forms, delivered inquiries/);
  });

  it("keeps the earlier published version unchanged and readable by ID when a new version replaces it, and turns on no channel", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    const placeBefore = await w.db.programLocation.findUnique({ where: { id: LOCATION } });
    const v1 = await submittedFirstForm(w, people);
    const published1 = await publishForm(w, people.reviewer, v1.id);
    assertStatus(published1, 200, "publish v1");
    assert.match(notice(published1.html), /Version 1 of the Canyon Path Residence .*application form is published\. Publishing a form doesn't turn on applications/);
    const v1Questions = await questionsOf(w, v1.id);

    // Draft 2 starts from version 1 with its questions copied under the same identities.
    const listing = await page(w, `/provider/programs/${CANYON}/listing`, people.editor);
    assert.match(listing.html, /Version 1 · Published · 4 questions/);
    assertStatus(await startForm(w, people.editor2), 200, "start v2");
    const v2 = await openForm(w);
    assert.equal(v2.versionNumber, 2);
    assert.equal(v2.baseVersionId, v1.id);
    let v2Questions = await questionsOf(w, v2.id);
    assert.deepEqual(v2Questions.map((q) => q.questionKey), v1Questions.map((q) => q.questionKey));
    // An unchanged copy can't be submitted.
    assertStatus(await submitForm(w, people.editor2), 409, "unchanged submit");

    assertStatus(await saveQuestion(w, people.editor2, v2Questions[0].id, { ...QUESTIONS.text, prompt: "Which city will you work in?" }), 200, "edit v2");
    assertStatus(await removeQuestion(w, people.editor2, v2Questions[3].id), 200, "remove v2");
    assertStatus(await submitForm(w, people.editor2), 200, "submit v2");
    const review = await page(w, reviewPath(v2.id), people.reviewer);
    assert.match(review.html, /Changed<\/strong>\. Published wording: Which city do you plan to work in after release\?/);
    assert.match(review.html, /Removed from published version 1/);
    assertStatus(await publishForm(w, people.reviewer, v2.id), 200, "publish v2");

    const [old, current] = await Promise.all([w.db.applicationFormVersion.findUnique({ where: { id: v1.id } }), publishedForm(w)]);
    assert.equal(old.status, "SUPERSEDED");
    assert.ok(old.supersededAt);
    assert.equal(current.id, v2.id);
    assert.deepEqual(await questionsOf(w, v1.id), v1Questions, "version 1's questions are exactly as published");

    // Version 1 stays readable by ID, for the editor and the reviewer.
    const byId = await page(w, `${formPath()}/versions/${v1.id}`, people.editor);
    assert.equal(byId.status, 200);
    assert.match(byId.html, /Replaced by a later published version/);
    assert.match(byId.html, /Which city do you plan to work in after release\?/);
    assert.match(byId.html, /How many weeks do you expect to stay\?/);
    const reviewer = await page(w, reviewPath(v1.id), people.reviewer2);
    assert.match(reviewer.html, /Published, then replaced by a later version/);
    assert.doesNotMatch(reviewer.html, /name="digest"/);

    // The database keeps published and superseded versions immutable.
    await assert.rejects(w.db.applicationFormQuestion.update({ where: { id: v1Questions[0].id }, data: { prompt: "Rewritten" } }), /only while their version is a DRAFT/);
    await assert.rejects(w.db.applicationFormQuestion.delete({ where: { id: v1Questions[0].id } }), /only while their version is a DRAFT/);
    await assert.rejects(w.db.applicationFormVersion.update({ where: { id: v1.id }, data: { status: "PUBLISHED", supersededAt: null } }), /immutable/);
    v2Questions = await questionsOf(w, v2.id);
    await assert.rejects(w.db.applicationFormQuestion.update({ where: { id: v2Questions[0].id }, data: { required: false } }), /only while their version is a DRAFT/);
    await assert.rejects(w.db.applicationFormVersion.delete({ where: { id: v1.id } }), /are kept/);
    await assert.rejects(w.db.applicationFormQuestion.create({ data: { formVersionId: v2.id, questionKey: crypto.randomUUID(), position: 9, questionType: "SHORT_TEXT", prompt: "Late?", required: false, choices: [] } }), /only while their version is a DRAFT/);

    // No channel changed.
    const placeAfter = await w.db.programLocation.findUnique({ where: { id: LOCATION } });
    assert.deepEqual(
      [placeAfter.participationStatus, placeAfter.inquiriesEnabled, placeAfter.applicationsEnabled],
      [placeBefore.participationStatus, placeBefore.inquiriesEnabled, placeBefore.applicationsEnabled],
    );
    assert.equal(placeAfter.applicationsEnabled, false);
  });

  it("refuses a submit whose digest no longer matches what is saved, and locks the draft once submitted", async (t) => {
    const w = await web(t);
    const people = await reviewTeam(w);
    assertStatus(await startForm(w, people.editor), 200, "start");
    assertStatus(await submitForm(w, people.editor, { digest: "0".repeat(64) }), 409, "empty submit");
    assertStatus(await addQuestion(w, people.editor, QUESTIONS.yesno), 200, "add");
    const shown = await shownDigest(w, people.editor, formPath());
    assertStatus(await addQuestion(w, people.editor2, QUESTIONS.number), 200, "add by editor2");
    // The first editor's page showed one question; the saved draft has two.
    const stale = await submitForm(w, people.editor, { digest: shown, revision: (await openForm(w)).revision });
    assertStatus(stale, 409, "stale digest");
    assert.match(stale.html, /not the ones saved now/);
    assertStatus(await submitForm(w, people.editor, { attest: false }), 400, "no attestation");
    assert.equal((await openForm(w)).status, "DRAFT");
    assertStatus(await submitForm(w, people.editor), 200, "submit");
    const locked = await openForm(w);
    assert.equal(locked.status, "IN_REVIEW");
    const [question] = await questionsOf(w, locked.id);
    const before = await formState(w);
    assertStatus(await saveQuestion(w, people.editor, question.id, QUESTIONS.text), 409, "edit in review");
    assertStatus(await addQuestion(w, people.editor, QUESTIONS.text), 409, "add in review");
    assertStatus(await startForm(w, people.editor), 409, "second start");
    assert.equal(await formState(w), before);
    const editorPage = await page(w, formPath(), people.editor);
    assert.match(plain(editorPage.html), /In review\. Locked against editing\./);
    assert.doesNotMatch(editorPage.html, /Add question/);
  });
});

