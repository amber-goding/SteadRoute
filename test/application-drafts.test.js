// Participant application drafts: start, save and resume (PRD sections 11, 12 and 23; wireframes 04 to 07). Each case
// uses ONE disposable fictional database (PGlite by default; see test/application-drafts-fixture.js for the labeled
// fixtures). Canyon Path's form is published through the ordinary editor and reviewer routes; participants use the
// hosted web address exactly as src/server.js builds it. On PGlite there is one connection, so "simultaneous" requests
// are serialized by the engine: the locks, compare-and-set writes and database constraints are what is verified, not
// multi-connection contention. Nothing connects to a hosted service, and nothing is sent to anyone.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { ids } from "../prisma/seed-data.js";
import { actionToken } from "../src/auth/browser-tokens.js";
import { ANSWER_LIMITS, missingRequired, progressSummary, readAnswers, sameAnswers } from "../src/participant/application-answers.js";
import { address, facilityKey } from "./enrollment-fixture.js";
import { page as providerPage } from "./provider-review-fixture.js";
import {
  QUESTIONS, addQuestion, assertStatus, formPath, openForm, publishForm, publishedForm, questionsOf, saveQuestion, startForm, submitForm,
} from "./application-forms-fixture.js";
import { captureLogger } from "./helpers.js";
import {
  A, B, CANYON, DESERT, PARTICIPANT_SESSION, activeDraft, answersOf, applicationScene, draftPath, draftState, fieldIn, newPath, participantAt, save,
  saveForm, startDraft, tableCounts, text,
} from "./application-drafts-fixture.js";

// Distinctive fictional answer text, searched for wherever it must not appear.
const MARKER = `fictional-answer-${randomBytes(6).toString("hex")}`;
const CITY = `Kingman ${MARKER}`;
const DAY = 24 * 60 * 60 * 1000;

// Starts A's draft through the start page and returns its ID.
async function started(s, p, location = CANYON) {
  const result = await startDraft(p, { location });
  assert.equal(result.status, 200, text(result.html).slice(0, 400));
  return (await activeDraft(s, A, location)).id;
}

describe("application answers (units)", () => {
  const q = (over) => ({ id: over.id ?? "q1", questionType: "SHORT_TEXT", required: false, choices: [], numberMin: null, numberMax: null, numberUnit: null, ...over });
  const questions = [
    q({ id: "t", required: true }),
    q({ id: "c", questionType: "SINGLE_CHOICE", choices: ["Within 2 weeks", "Not sure yet"], required: true }),
    q({ id: "y", questionType: "YES_NO_UNSURE" }),
    q({ id: "n", questionType: "NUMBER", numberMin: 1, numberMax: 52, numberUnit: "weeks" }),
  ];
  it("reads blank answers as not answered and keeps valid ones typed", () => {
    const blank = readAnswers(questions, {});
    assert.deepEqual([blank.errors, blank.answers.size], [[], 0]);
    const filled = readAnswers(questions, { q_t: "  Kingman  ", q_c: "Not sure yet", q_y: "Unsure", q_n: "12" });
    assert.deepEqual(filled.errors, []);
    assert.deepEqual([...filled.answers], [["t", "Kingman"], ["c", "Not sure yet"], ["y", "Unsure"], ["n", 12]]);
    assert.equal(filled.values.t, "  Kingman  ", "the form shows what was typed");
  });
  it("refuses answers that don't fit their question, naming the question", () => {
    const bad = readAnswers(questions, { q_t: "x".repeat(ANSWER_LIMITS.text + 1), q_c: "Tomorrow", q_y: "Maybe", q_n: "53" });
    assert.deepEqual(bad.errors.map((e) => e.field), ["q-t", "q-c", "q-y", "q-n"]);
    assert.match(bad.errors[0].message, /^Question 1: Shorten your answer to 300 characters or fewer\. It has 301 characters now\.$/);
    assert.match(bad.errors[3].message, /^Question 4: Enter a whole number from 1 to 52\.$/);
    assert.equal(bad.answers.size, 0);
    for (const [field, value] of [["q_t", "two\nlines"], ["q_t", "hidden‮text"], ["q_n", "1.5"], ["q_n", "-3"], ["q_n", "1,000"], ["q_t", ["a", "b"]]]) {
      assert.equal(readAnswers(questions, { [field]: value }).errors.length, 1, JSON.stringify(value));
    }
    assert.equal(readAnswers(questions, { q_c: "not sure yet" }).errors.length, 1, "a choice must match exactly");
  });
  it("lists blank required questions and summarizes without a percentage", () => {
    const saved = new Map([["c", "Not sure yet"], ["n", 3]]);
    assert.deepEqual(missingRequired(questions, saved).map((m) => m.number), [1]);
    assert.equal(progressSummary(questions, saved).text, "1 required answer still needed. 2 of 4 questions answered.");
    assert.equal(progressSummary(questions, new Map([["t", "x"], ["c", "Not sure yet"]])).text, "Every required question has an answer. 2 of 4 questions answered.");
    assert.equal(sameAnswers(new Map([["n", 3]]), new Map([["n", 3]])), true);
    assert.equal(sameAnswers(new Map([["n", 3]]), new Map([["n", "3"]])), false);
  });
});

describe("participant application drafts (service and HTTP)", () => {
  it("starts from the program profile on the published version, saves an incomplete draft, lists it and resumes it after signing in again", async (t) => {
    const capture = captureLogger();
    const s = await applicationScene(t, { logger: capture.logger });
    const p = await participantAt(s);

    // The profile offers the start, and the start page shows the reviewed questions of version 1.
    const profile = await p.get(`/programs/${CANYON}`);
    assert.match(profile.html, new RegExp(`href="${newPath()}">Start application`));
    assert.match(text(profile.html), /You can start an application, review it and approve the exact version\. An authorized COIII at your facility then submits it for DOC review\. Delivery to the program isn't available in SteadRoute yet\./);
    const startPage = await p.get(newPath());
    assert.equal(startPage.status, 200);
    const startText = text(startPage.html);
    for (const expected of ["Start an application", "Canyon Path Residence", "application form version 1", QUESTIONS.text.prompt, QUESTIONS.choice.prompt,
      "Required · A short written answer", "Optional · A whole number from 1 to 52 (weeks)", "Only you can see it."]) {
      assert.ok(startText.includes(expected), expected);
    }
    assert.equal(fieldIn(startPage.html, newPath(), "form"), s.v1.id, "the start form names the version it shows");

    // Starting writes only the draft row, pinned to version 1, with no answers.
    const before = await tableCounts(s.db);
    const result = await startDraft(p, { page: startPage });
    assert.equal(result.status, 200);
    assert.match(text(result.html), /Application draft started\. Only you can see it\. Nothing has been sent\./);
    const draft = await activeDraft(s);
    assert.deepEqual([draft.formVersionId, draft.revision, draft.status], [s.v1.id, 1, "DRAFT"]);
    const afterStart = await tableCounts(s.db);
    assert.deepEqual(Object.entries(afterStart).filter(([name, n]) => before[name] !== n), [["participant_application_drafts", 1]]);

    // A partial save: the city (required) stays blank; the choice, yes/no and number are answered.
    const saved = await save(s, p, draft.id, { 2: "Not sure yet", 3: "Yes", 4: "12" });
    assert.equal(saved.status, 200, text(saved.html).slice(0, 400));
    const savedText = text(saved.html);
    assert.match(savedText, /Application draft saved\. Only you can see it\. It has not been sent\./);
    assert.match(savedText, /What's still needed Based on your last save\. 1 required question is still blank: Question 1: Which city do you plan to work in after release\?/);
    assert.match(saved.html, new RegExp(`href="#q-${s.questions[0].id}">Question 1:`), "the missing question links to its field");
    assert.match(savedText, /3 of 4 questions answered\./);
    assert.ok(!/\d+%/.test(savedText), "no completion percentage");
    const rows = await answersOf(s, draft.id);
    assert.deepEqual(rows.map((r) => [r.answerText, r.answerNumber]).sort(), [["Not sure yet", null], ["Yes", null], [null, 12]].sort());
    assert.equal((await activeDraft(s)).revision, 2);
    const afterSave = await tableCounts(s.db);
    assert.deepEqual(Object.entries(afterSave).filter(([name, n]) => afterStart[name] !== n), [["participant_application_answers", 3]], "a save writes only answers (and the draft row)");

    // Add the city, then sign out; the workspace and profile show the draft after signing in again.
    assert.equal((await save(s, p, draft.id, { 1: CITY })).status, 200);
    const out = await p.post("/participant/sign-out", { csrf: actionToken("sign-out", p.cookie(PARTICIPANT_SESSION)) });
    assert.equal(out.status, 303);
    const again = await participantAt(s);
    const workspace = text((await again.get("/participant")).html);
    assert.match(workspace, /My applications .*Canyon Path Residence Draft · Not sent Canyon Path · Bullhead City, AZ Every required question has an answer\. 4 of 4 questions answered\. Only you can see this draft\. Application form version 1 · Last saved/);
    assert.ok(workspace.indexOf("My applications") < workspace.indexOf("My questions"), "applications come before questions (wireframe 05)");
    const resumed = await again.get(draftPath(draft.id));
    assert.equal(resumed.status, 200);
    assert.match(resumed.html, new RegExp(`name="q_${s.questions[0].id}" type="text" autocomplete="off" value="${CITY}"`));
    assert.match(resumed.html, new RegExp(`name="q_${s.questions[1].id}" value="Not sure yet" checked`));
    assert.match(resumed.html, new RegExp(`name="q_${s.questions[3].id}" type="text" inputmode="numeric" autocomplete="off" value="12"`));
    assert.match(text((await again.get(`/programs/${CANYON}`)).html), /Continue your application : Canyon Path Residence Draft · Not sent\. Only you can see it\. Every required question has an answer\./);

    // Answers never reach a URL or a log line.
    assert.ok(!capture.lines.some((line) => line.includes(MARKER)), "no log line carries an answer");
  });

  it("keeps typed answers on a validation error, saves nothing, and saves after the fix; an identical save changes nothing", async (t) => {
    const s = await applicationScene(t);
    const p = await participantAt(s);
    const draftId = await started(s, p);
    const before = await draftState(s);
    const refused = await save(s, p, draftId, { 1: CITY, 2: "Tomorrow", 4: "fifty" });
    assert.equal(refused.status, 400);
    const refusedText = text(refused.html);
    assert.match(refusedText, /There is a problem with your answers Question 2: Choose one of the listed answers\. Question 4: Enter a whole number from 1 to 52, using digits only\. Nothing was saved\. Your answers are still in the form\./);
    assert.match(refused.html, new RegExp(`value="${CITY}"`), "the typed city is kept");
    assert.match(refused.html, /value="fifty" aria-describedby="[^"]*-error" aria-invalid="true"/);
    assert.equal(await draftState(s), before, "nothing was written");

    const fixed = await save(s, p, draftId, { 1: CITY, 2: "Within a month", 4: "8" }, { page: refused });
    assert.equal(fixed.status, 200, text(fixed.html).slice(0, 300));
    assert.equal((await activeDraft(s)).revision, 2);
    const same = await save(s, p, draftId, {}, { page: fixed });
    assert.match(text(same.html), /There were no changes to save\. Your application draft is saved\./);
    assert.equal((await activeDraft(s)).revision, 2, "an identical save writes nothing");

    // Clearing an answer removes its row.
    assert.equal((await save(s, p, draftId, { 4: "" })).status, 200);
    assert.equal((await answersOf(s, draftId)).length, 2);
  });
});

describe("application drafts: races, privacy and form versions", () => {
  it("refuses a save from an older page, shows the saved answers beside the typed ones, and replaces them only on a knowing second save", async (t) => {
    const s = await applicationScene(t);
    const p = await participantAt(s);
    const draftId = await started(s, p);
    const older = await p.get(draftPath(draftId));
    const newer = await p.get(draftPath(draftId));
    assert.equal((await save(s, p, draftId, { 1: "Flagstaff", 2: "Within 2 weeks" }, { page: newer })).status, 200);
    const before = await draftState(s);

    const stale = await save(s, p, draftId, { 1: CITY, 4: "20" }, { page: older });
    assert.equal(stale.status, 409);
    const staleText = text(stale.html);
    assert.match(staleText, /This application was changed on another page, so your answers were not saved\./);
    assert.match(staleText, /Your saved answers 1\. Which city do you plan to work in after release\? Flagstaff 2\. Which move-in window works for you\? Within 2 weeks/);
    assert.match(stale.html, new RegExp(`value="${CITY}"`), "this page's typed answers stay in the form");
    assert.equal(fieldIn(stale.html, draftPath(draftId), "revision"), "2", "the form now names the saved revision");
    assert.equal(await draftState(s), before, "the older page wrote nothing");

    // Saving again from that page replaces the saved answers knowingly.
    const replaced = await save(s, p, draftId, {}, { page: stale });
    assert.equal(replaced.status, 200, text(replaced.html).slice(0, 300));
    const rows = await answersOf(s, draftId);
    assert.deepEqual(rows.map((r) => r.answerText ?? r.answerNumber).sort(), [CITY, 20].sort());
    assert.equal((await activeDraft(s)).revision, 3);

    // A form with no usable revision or token writes nothing either.
    const body = await saveForm(s, p, draftId, { 1: "Prescott" });
    assert.equal((await p.post(draftPath(draftId), { ...body, revision: "x" })).status, 400);
    assert.equal((await p.post(draftPath(draftId), { ...body, csrf: "forged" })).status, 403);
    assert.equal((await activeDraft(s)).revision, 3);
  });

  it("allows one active draft per participant and program-location, however the start is repeated", async (t) => {
    const s = await applicationScene(t);
    const p = await participantAt(s);
    const page = await p.get(newPath());
    const results = await Promise.all([startDraft(p, { page }), startDraft(p, { page })]);
    assert.deepEqual(results.map((r) => r.status), [200, 200]);
    const notes = results.map((r) => text(r.html));
    assert.equal(notes.filter((n) => n.includes("Application draft started.")).length, 1);
    assert.equal(notes.filter((n) => n.includes("You already have an application draft for this program, so nothing new was started.")).length, 1);
    assert.equal(await s.db.participantApplicationDraft.count(), 1);
    const draft = await activeDraft(s);

    // The start page and a later start both lead to the existing draft.
    const again = await p.get(newPath());
    assert.deepEqual([again.status, again.location], [303, draftPath(draft.id)]);
    assert.equal((await startDraft(p, { page })).status, 200);
    assert.equal(await s.db.participantApplicationDraft.count(), 1);
    // The database refuses a second active draft for the pair even without the service.
    await assert.rejects(s.db.participantApplicationDraft.create({ data: { accountId: A.id, programLocationId: CANYON, formVersionId: s.v1.id, createdAt: s.w.now(), lastEditedAt: s.w.now() } }), /Unique constraint|one_active/);
  });

  it("keeps each draft private to its owner: other participants, staff and providers can't read or change it", async (t) => {
    const s = await applicationScene(t);
    const p = await participantAt(s);
    const draftId = await started(s, p);
    assert.equal((await save(s, p, draftId, { 1: CITY })).status, 200);
    const before = await draftState(s);

    // Participant B: A's draft looks like a missing page, for reading and for saving with B's own valid token.
    const b = await participantAt(s, B);
    assert.equal((await b.get(draftPath(draftId))).status, 404);
    const forged = { csrf: actionToken(`application:save:${draftId}`, b.cookie(PARTICIPANT_SESSION)), revision: "2", [`q_${s.questions[0].id}`]: "Taken over" };
    const write = await b.post(draftPath(draftId), forged);
    assert.equal(write.status, 404);
    assert.ok(!write.html.includes(MARKER));
    assert.equal(await draftState(s), before);
    const bWorkspace = text((await b.get("/participant")).html);
    assert.match(bWorkspace, /You don't have any application drafts\./);
    assert.ok(!bWorkspace.includes(MARKER));

    // Signed out, or with a professional session in place of a participant one: the sign-in page, never the draft.
    const anonymous = await s.main.send(draftPath(draftId));
    assert.equal(anonymous.status, 200);
    assert.ok(!(await anonymous.text()).includes(MARKER));
    const professional = await s.main.send(draftPath(draftId), { cookie: `${PARTICIPANT_SESSION}=${s.people.editor.session}` });
    assert.equal(professional.status, 401);
    assert.ok(!(await professional.text()).includes(MARKER));
    const providerPost = await s.main.send(draftPath(draftId), { method: "POST", cookie: `${PARTICIPANT_SESSION}=${s.people.editor.session}`, body: forged });
    assert.equal(providerPost.status, 401);
    assert.equal(await draftState(s), before);

    // Provider and reviewer pages for this program's form never show participant answers.
    for (const [who, path] of [[s.people.editor, formPath()], [s.people.editor, `/provider/programs/${ids.programs.canyon}/listing`],
      [s.people.reviewer, `/provider/form-reviews/${s.v1.id}`], [s.people.editor, `${formPath()}/versions/${s.v1.id}`]]) {
      const shown = await providerPage(s.w, path, who);
      assert.equal(shown.status, 200, path);
      assert.ok(!shown.html.includes(MARKER), path);
    }

    // Facility staff: the Saguaro queue and A's permission page show nothing of the draft.
    const supervisor = await s.w.onboard(s.w.admin.session, address("sup.applications"), facilityKey("SUPERVISOR", "saguaro"), "Fictional Applications Supervisor");
    const officer = await s.w.invite(supervisor.session, address("officer.applications"), facilityKey("COIII", "saguaro"), "Fictional Applications Officer");
    await s.w.approve(supervisor.session, officer.id);
    const coiii = await s.w.login(officer.email, officer.password);
    for (const path of [`/staff/queue/${A.facility}`, `/professional`]) {
      const shown = await providerPage(s.w, path, coiii);
      assert.ok([200, 303].includes(shown.status), `${path} answered ${shown.status}`);
      assert.ok(!shown.html.includes(MARKER), path);
    }

    // Only the participant application store reads or writes draft content. The staff submission step reaches the draft only to count it,
    // change its status and consent state, and ask the store for the exact approved version; it never selects answers or information itself.
    // The DOC review step reaches the draft only to lock it and move a returned version to RETURNED in the decision transaction; it reads content through the store. The delivery service locks the draft row (so withdrawal and delivery cannot both win) and copies content only through the store. The modules are named so a new reader of the draft tables fails this test.
    const readers = [];
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = `${dir}/${entry.name}`;
        if (entry.isDirectory()) { if (entry.name !== "generated") walk(path); continue; }
        if (/\.js$/.test(entry.name) && /\.participantApplication(Draft|Answer)\.|(FROM|UPDATE|INTO|JOIN)\s+"?participant_application_/.test(readFileSync(path, "utf8"))) readers.push(path);
      }
    };
    walk("src");
    assert.deepEqual(readers.sort(), ["src/delivery/service.js", "src/participant/application-store.js", "src/staff/application-reviews.js", "src/staff/application-submissions.js"]);
    const reviewSource = readFileSync("src/staff/application-reviews.js", "utf8");
    assert.ok(!/participantApplicationAnswer|participant_application_answers/i.test(reviewSource), "the review step doesn't read answer rows itself");
    const staffSource = readFileSync("src/staff/application-submissions.js", "utf8");
    assert.ok(!/participantApplicationAnswer|participant_application_answers|\.findMany\(\{[^}]*draft/i.test(staffSource), "the submission step doesn't read answer rows");
  });

  it("keeps an existing draft on its own form version when a newer version is published, and starts new drafts on the newer one", async (t) => {
    const s = await applicationScene(t);
    const p = await participantAt(s);
    const draftId = await started(s, p);
    assert.equal((await save(s, p, draftId, { 1: CITY, 2: "Within a month", 4: "6" })).status, 200);
    const answersBefore = await answersOf(s, draftId);
    // B opens the start page while version 1 is still published.
    const b = await participantAt(s, B);
    const bStartPage = await b.get(newPath());
    assert.equal(fieldIn(bStartPage.html, newPath(), "form"), s.v1.id);

    // The editors publish version 2: question 1 reworded, a new question added. A reviewer who didn't work on it publishes.
    assertStatus(await startForm(s.w, s.people.editor), 200, "start version 2");
    const draftV2 = await openForm(s.w);
    const [first] = await questionsOf(s.w, draftV2.id);
    assertStatus(await saveQuestion(s.w, s.people.editor, first.id, { ...QUESTIONS.text, prompt: "Which town will you work in?" }), 200, "reword");
    assertStatus(await addQuestion(s.w, s.people.editor, { type: "YES_NO_UNSURE", prompt: "Do you have a state ID?" }), 200, "add");
    assertStatus(await submitForm(s.w, s.people.editor), 200, "submit version 2");
    assertStatus(await publishForm(s.w, s.people.reviewer, draftV2.id), 200, "publish version 2");
    const v2 = await publishedForm(s.w);
    assert.equal((await s.db.applicationFormVersion.findUnique({ where: { id: s.v1.id } })).status, "SUPERSEDED");

    // A's draft: still version 1's questions and answers, with a plain note; nothing was remapped.
    const shown = await p.get(draftPath(draftId));
    const shownText = text(shown.html);
    assert.match(shownText, /Application form version 1/);
    assert.match(shownText, /A newer form version was published The program published application form version 2\. Your draft stays on version 1: its questions and your answers have not changed\./);
    assert.ok(shownText.includes(QUESTIONS.text.prompt) && !shownText.includes("Which town will you work in?") && !shownText.includes("Do you have a state ID?"));
    assert.match(shown.html, new RegExp(`value="${CITY}"`));
    assert.deepEqual(await answersOf(s, draftId), answersBefore, "publishing changed no answer");
    assert.equal((await activeDraft(s)).formVersionId, s.v1.id);

    // It can still be edited and saved on version 1.
    assert.equal((await save(s, p, draftId, { 3: "No" }, { page: shown })).status, 200);
    const draft = await activeDraft(s);
    assert.deepEqual([draft.formVersionId, draft.revision], [s.v1.id, 3]);
    const v1Questions = new Set(s.questions.map((q) => q.id));
    assert.ok((await answersOf(s, draftId)).every((row) => v1Questions.has(row.questionId)), "every answer is to a version 1 question");

    // B's start page from before the publication starts nothing; the current page starts on version 2.
    const stale = await startDraft(b, { page: bStartPage });
    assert.equal(stale.status, 409);
    assert.match(text(stale.html), /The program published a new version of its application form after this page opened, so nothing was started\./);
    assert.equal(fieldIn(stale.html, newPath(), "form"), v2.id, "the refreshed page offers version 2");
    assert.equal(await activeDraft(s, B), null);
    assert.equal((await startDraft(b, { page: stale })).status, 200);
    assert.equal((await activeDraft(s, B)).formVersionId, v2.id);
    // The database refuses a new draft on a superseded version, and refuses moving a draft to another version.
    await assert.rejects(s.db.participantApplicationDraft.create({ data: { accountId: ids.accounts.participantC, programLocationId: CANYON, formVersionId: s.v1.id, createdAt: s.w.now(), lastEditedAt: s.w.now() } }), /published form version|participant account/);
    await assert.rejects(s.db.participantApplicationDraft.update({ where: { id: draftId }, data: { formVersionId: v2.id, revision: { increment: 1 } } }), /keeps its participant, program-location, form version/);
    await assert.rejects(s.db.participantApplicationAnswer.create({ data: { draftId, questionId: (await questionsOf(s.w, v2.id)).at(-1).id, answerText: "Yes" } }), /own form version/);
  });

  it("applies the start rules at the action but never requires them to edit an existing draft", async (t) => {
    const s = await applicationScene(t);
    const p = await participantAt(s);
    const b = await participantAt(s, B);
    const draftId = await started(s, p);
    const canStart = async () => text((await b.get(`/programs/${CANYON}`)).html);
    const blocked = async (reason) => {
      const page = await b.get(newPath());
      assert.equal(page.status, 403, reason);
      assert.ok(text(page.html).includes(reason), reason);
      assert.ok(!page.html.includes(`name="form"`), "no start form");
    };

    // The participant's own permission off: no new start, but the existing draft saves.
    await s.db.participantCapability.updateMany({ where: { participantProfileId: B.profile }, data: { applicationsEnabled: false } });
    await blocked("Your COIII needs to turn on applications for you before you can start one.");
    assert.match(await canStart(), /Your COIII needs to turn on applications for you before you can start one\. Application drafts you already saved stay in your workspace \./);
    await s.db.participantCapability.updateMany({ where: { participantProfileId: A.profile }, data: { applicationsEnabled: false } });
    assert.equal((await save(s, p, draftId, { 1: "Flagstaff" })).status, 200, "permission off: still editable");

    // The facility setting off, then the program's application setting off.
    await s.db.participantCapability.updateMany({ where: { participantProfileId: B.profile }, data: { applicationsEnabled: true } });
    await s.db.facility.update({ where: { id: B.facility }, data: { applicationsEnabled: false } });
    await blocked("Your facility isn't allowing new applications right now.");
    await s.db.facility.update({ where: { id: B.facility }, data: { applicationsEnabled: true } });
    await s.db.facility.update({ where: { id: A.facility }, data: { applicationsEnabled: false } });
    assert.equal((await save(s, p, draftId, { 1: "Prescott" })).status, 200, "facility off: still editable");
    await s.db.programLocation.update({ where: { id: CANYON }, data: { applicationsEnabled: false } });
    await blocked("This program doesn't take applications through SteadRoute right now.");
    assert.equal((await save(s, p, draftId, { 1: "Kingman" })).status, 200, "program closed: still editable");
    assert.match(text((await p.get(`/programs/${CANYON}`)).html), /Continue your application : Canyon Path Residence/);

    // A program with the setting on but no published form, and a research listing: no start.
    await s.db.programLocation.update({ where: { id: DESERT }, data: { applicationsEnabled: true } });
    const desert = await b.get(newPath(DESERT));
    assert.equal(desert.status, 403);
    assert.match(text(desert.html), /This program hasn't published an application form in SteadRoute yet\./);
    assert.ok(!desert.html.includes(`name="form"`));
    assert.match(text((await b.get(`/programs/${DESERT}`)).html), /Applications Not available right now\. This program hasn't published an application form in SteadRoute yet\./);
    const research = await b.get(newPath(ids.programLocations.riverbend));
    assert.equal(research.status, 403);
    assert.match(text(research.html), /This is a research listing\. The program doesn't take applications through SteadRoute\./);
    // A start posted anyway writes nothing.
    await s.db.programLocation.update({ where: { id: CANYON }, data: { applicationsEnabled: true } });
    await s.db.facility.update({ where: { id: B.facility }, data: { applicationsEnabled: false } });
    const page = await b.get(`/programs/${CANYON}`);
    assert.ok(page.status === 200);
    const posted = await b.post(newPath(), { csrf: actionToken(`application:start:${CANYON}`, b.cookie(PARTICIPANT_SESSION)), form: s.v1.id });
    assert.equal(posted.status, 403);
    assert.match(text(posted.html), /Your facility isn't allowing new applications right now\. .*Nothing was started\.|Nothing was started\. .*Your facility isn't allowing new applications right now\./);
    assert.equal(await activeDraft(s, B), null);
  });

  it("shows a draft read-only while its listing isn't shown, and refuses saves after the session ends", async (t) => {
    const s = await applicationScene(t);
    const p = await participantAt(s);
    const draftId = await started(s, p);
    assert.equal((await save(s, p, draftId, { 1: CITY })).status, 200);
    const page = await p.get(draftPath(draftId));

    // The session ends (idle limit): the save writes nothing and the page shows no answers.
    s.w.advance(6 * 60 * 1000);
    const before = await draftState(s);
    const ended = await save(s, p, draftId, { 1: "Prescott" }, { page });
    assert.equal(ended.status, 401);
    assert.ok(!ended.html.includes(MARKER));
    assert.match(text(ended.html), /Your session ended, so nothing was saved\. Your last saved draft is kept\. Sign in again to continue\./);
    assert.equal(await draftState(s), before);

    // Past day 60 the listing leaves search: the draft is read-only, names no program, and refuses a save.
    s.w.advance(50 * DAY);
    const late = await participantAt(s);
    const readOnly = await late.get(draftPath(draftId));
    assert.equal(readOnly.status, 200);
    const readOnlyText = text(readOnly.html);
    assert.match(readOnlyText, /Program no longer available/);
    assert.ok(!readOnlyText.includes("Canyon Path Residence"));
    assert.ok(readOnlyText.includes(CITY), "the participant can still read their own answers");
    assert.ok(!readOnly.html.includes(`action="${draftPath(draftId)}`), "no save form");
    const refused = await late.post(draftPath(draftId), { csrf: actionToken(`application:save:${draftId}`, late.cookie(PARTICIPANT_SESSION)), revision: "2", [`q_${s.questions[0].id}`]: "Prescott" });
    assert.equal(refused.status, 409);
    assert.match(text(refused.html), /This program isn't available right now, so your changes were not saved\./);
    assert.equal(await draftState(s), before);
    assert.match(text((await late.get("/participant")).html), /Application draft 1 Draft · Not sent This program isn't available right now/);
    assert.equal((await late.get(newPath())).status, 404, "no start for a program that isn't shown");
  });

  it("refuses answers that don't fit their question at the database, whatever path writes them", async (t) => {
    const s = await applicationScene(t);
    const p = await participantAt(s);
    const draftId = await started(s, p);
    const [textQ, choiceQ, yesnoQ, numberQ] = s.questions;
    const bad = [
      { questionId: choiceQ.id, answerText: "Tomorrow" },
      { questionId: yesnoQ.id, answerText: "Maybe" },
      { questionId: numberQ.id, answerNumber: 53 },
      { questionId: numberQ.id, answerText: "12" },
      { questionId: textQ.id, answerText: "two\nlines" },
      { questionId: textQ.id, answerText: " padded" },
      { questionId: textQ.id, answerText: "both", answerNumber: 1 },
    ];
    for (const data of bad) await assert.rejects(s.db.participantApplicationAnswer.create({ data: { draftId, ...data } }), undefined, JSON.stringify(data));
    await s.db.participantApplicationAnswer.create({ data: { draftId, questionId: numberQ.id, answerNumber: 52 } });
    await assert.rejects(s.db.participantApplicationDraft.update({ where: { id: draftId }, data: { revision: 5 } }), /advances the revision by one/);
    await assert.rejects(s.db.participantApplicationDraft.create({ data: { accountId: ids.accounts.editorCanyon, programLocationId: CANYON, formVersionId: s.v1.id, createdAt: s.w.now(), lastEditedAt: s.w.now() } }), /participant account/);
  });
});
