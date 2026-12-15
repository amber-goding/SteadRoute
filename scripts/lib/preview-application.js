// The fictional application example for the one-click workspace preview (Open SteadRoute Preview.cmd). It runs at each
// launch, before the preview window opens, against the launcher-owned preview database, but each of its four steps is
// done ONCE. When a step finishes, the preview records it in the rehearsal's private state (`applicationExample` in
// private/secrets.json), and a recorded step never runs again. So a setting or permission someone turns off afterward,
// in the preview or directly, stays off at the next launch; the overview says it is off. A step that didn't finish (the
// window was closed, a sign-in failed) is not recorded and is resumed at the next launch. Each step first checks what
// already exists, so resuming adds only what is missing. Nothing is reset, deleted or rewritten.
//
// What it makes ready, so the Participant (fictional Participant C at Saguaro) can start an application to fictional
// Canyon Path Residence:
// 1. Channel settings, written directly because no management screen exists for them yet (the same precedent as the
//    hosted baseline's facility settings): the Saguaro facility's application setting and Canyon Path's application
//    setting are turned on. Both rows must be marked fictional, and Canyon Path must be participating; otherwise nothing
//    is written.
// 2. Participant permission, through the ordinary DOC pages: if the preview's Saguaro COIII has no delegation, the
//    Saguaro supervisor signs in at a separately authorized DOC browser and authorizes it with a recorded reason (the
//    grant is then revoked); the COIII then turns on Participant C's application permission with a recorded reason.
//    Participant C is activated first through the usual staff-issued code if needed.
// 3. Application review authority, through the ordinary DOC coverage page: the Saguaro supervisor authorizes the preview's
//    Saguaro COIII to review participant applications in DOC review, with a recorded reason, unless that authority is
//    already open. This is separate from question review authority and from the permission delegation above.
// 4. A reviewed application form, through the ordinary provider and reviewer pages: when Canyon Path has no form at all,
//    the Canyon Path listing editor drafts four fictional questions and submits them, and the designated reviewer (who
//    didn't work on it) confirms the three checks and publishes it. The version this step starts is recorded at once, so
//    an interrupted draft or review is finished next time. If a form is already published it is used as it is; an open
//    form this step didn't start is left alone and the overview says how to finish it.
//
// 5. The Canyon Path intake account, through the ordinary enrollment pages (the manager invites it, the invitee redeems the
//    simulated link, the designated reviewer verifies it, the manager grants INTAKE_STAFF for the whole organization, and
//    the invitee completes authenticator setup). It is what the Intake workspace signs in as, and it has the same
//    access any intake person has: the Inbox needs this permission for the program, and being a manager or editor
//    doesn't give it. Delivery to the program's inbox needs no one signed in; the account only reads and acknowledges.
//
// A preview prepared by the earlier launcher (before steps were recorded) has no record. Before anything runs, its
// database is read for that launcher's traces (adoptEarlierSetup). The steps it finished are recorded as done ("adopted")
// without being run again, so a setting or permission turned off since then stays off. A new folder has no traces and
// is set up as usual. The record is written before the first step, so a later interrupted setup is resumed, never
// mistaken for an earlier launcher's folder.
//
// No credential is printed or logged. Every person, setting, reason and question is fictional.
import * as fixtures from "../../prisma/seed-data.js";
import { SAGUARO_ID, writeState } from "./rehearsal.js";
import { INTAKE_PERSON, enrollIntake } from "./rehearsal-prepare.js";
import { postForm, signInParticipant, signInProfessional, statusOf } from "./workspace-browser.js";

const { ids } = fixtures;
export const CANYON_PROGRAM = ids.programs.canyon;
export const CANYON_LOCATION = ids.programLocations.canyon;
const C_PROFILE = fixtures.participantProfiles.find((p) => p.accountId === ids.accounts.participantC).id;

// The example's questions: one of each controlled type, nothing sensitive.
export const EXAMPLE_QUESTIONS = Object.freeze([
  Object.freeze({ type: "SHORT_TEXT", prompt: "Which city or town do you plan to work in after release?", help: "A city name is enough.", required: "yes" }),
  Object.freeze({ type: "SINGLE_CHOICE", prompt: "Which move-in window would work for you?", choices: "Within 2 weeks of release\nWithin a month of release\nNot sure yet", required: "yes" }),
  Object.freeze({ type: "YES_NO_UNSURE", prompt: "Can you attend a weekly house meeting on Tuesday evenings?" }),
  Object.freeze({ type: "NUMBER", prompt: "How many weeks do you expect to stay?", numberMin: "1", numberMax: "52", numberUnit: "weeks" }),
]);
const REASON = "Fictional preview: enable the application draft walkthrough";
const APPLICATION_REVIEW_REASON = "Fictional preview: authorize the application review walkthrough";

const decode = (value) => value.replaceAll("&#39;", "'").replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");

// The hidden fields of the page's form whose action is exactly `action`, or null.
export function hiddenFields(html, action) {
  const form = (html.match(/<form\b[^>]*>[\s\S]*?<\/form>/g) ?? []).find((block) => block.split(">")[0].includes(`action="${action}"`));
  if (!form) return null;
  const fields = {};
  for (const [, name, value] of form.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)) fields[name] = decode(value);
  return fields;
}

class ExampleProblem extends Error {}
const fail = (message) => { throw new ExampleProblem(message); };

// Opens `page` (following same-site redirects), then posts its `action` form with `fields` added. Returns the status.
async function submit(request, origin, page, action, fields = {}) {
  const shown = await request.get(origin + page);
  const html = await shown.text();
  await shown.dispose();
  const hidden = shown.ok() ? hiddenFields(html, action) : null;
  if (!hidden) fail(`The form at ${page} was not available.`);
  const response = await request.post(origin + action, { form: { ...hidden, ...fields }, maxRedirects: 0 });
  const status = response.status();
  await response.dispose();
  return status;
}
const expectOk = (status, step) => { if (status !== 200) fail(`${step} answered ${status}.`); };

// 1. The two fictional channel settings (no management screen exists yet).
async function enableChannels(db) {
  return db.$transaction(async (tx) => {
    const facility = await tx.facility.findUnique({ where: { id: SAGUARO_ID }, select: { isFictional: true, applicationsEnabled: true } });
    const place = await tx.programLocation.findUnique({
      where: { id: CANYON_LOCATION }, select: { applicationsEnabled: true, participationStatus: true, program: { select: { organization: { select: { isFictional: true } } } } },
    });
    if (!facility?.isFictional || !place?.program.organization.isFictional) fail("The Saguaro facility or Canyon Path is missing or not fictional, so no setting was changed.");
    if (place.participationStatus !== "PARTICIPATING") fail("Canyon Path isn't participating in this preview, so its application setting was left off.");
    if (!facility.applicationsEnabled) await tx.facility.update({ where: { id: SAGUARO_ID }, data: { applicationsEnabled: true } });
    if (!place.applicationsEnabled) await tx.programLocation.update({ where: { id: CANYON_LOCATION }, data: { applicationsEnabled: true } });
  });
}

// 2. Participant C's application permission, through the DOC pages.
async function enablePermission({ db, urls, state, api, helpers }) {
  const capability = await db.participantCapability.findUnique({ where: { participantProfileId_facilityId: { participantProfileId: C_PROFILE, facilityId: SAGUARO_ID } }, select: { applicationsEnabled: true } });
  if (capability?.applicationsEnabled) return;
  const coiii = await db.account.findUnique({ where: { organizationalEmail: state.people.coiii.email }, select: { id: true } });
  const assignment = coiii && await db.accessAssignment.findFirst({ where: { accountId: coiii.id, permissionGroup: "COIII", facilityId: SAGUARO_ID, status: "ACTIVE" }, select: { id: true } });
  if (!assignment) fail("The preview's Saguaro COIII has no active assignment.");
  const delegated = await db.capabilityDelegation.count({ where: { assignmentId: assignment.id, revokedAt: null } });
  if (!delegated) {
    // The supervisor's own DOC browser. Authorizing it replaces the COIII browser's grant; the COIII signs in again below.
    const station = await api.newContext();
    try {
      const request = station.request;
      if ((await helpers.statusOf(await helpers.postForm(request, urls.doc, "/workstation/authorize", { secret: state.workstationSecret }, "/workstation"))) !== 303) fail("The supervisor's DOC browser couldn't be authorized.");
      await helpers.signInProfessional(station, urls.doc, state.people.supervisor);
      const coverage = `/staff/coverage/${SAGUARO_ID}`;
      expectOk(await submit(request, urls.doc, coverage, `${coverage}/assignments/${assignment.id}/delegate`, { reason: REASON }), "Authorizing the COIII to manage participant permissions");
      await submit(request, urls.doc, "/professional", "/professional/sign-out").catch(() => {});
      await request.post(urls.doc + "/workstation/revoke", { form: { secret: state.workstationSecret }, maxRedirects: 0 }).then((r) => r.dispose());
    } finally {
      await station.close();
    }
  }
  // Participant C must be active before the permission can be turned on; the usual staff-issued code activates them.
  const doc = await api.workstation();
  await helpers.signInParticipant(api.context("participant"), doc, urls, state);
  const page = `/staff/capabilities/${SAGUARO_ID}/participants/${C_PROFILE}`;
  expectOk(await submit(doc.request, urls.doc, page, `${page}/applications`, { reason: REASON }), "Turning on Participant C's application permission");
}

// Application review authority for the preview's Saguaro COIII (the supervisor grants it on the coverage page).
async function authorizeApplicationReview({ db, urls, state, api, helpers }) {
  const coiii = await db.account.findUnique({ where: { organizationalEmail: state.people.coiii.email }, select: { id: true } });
  const assignment = coiii && await db.accessAssignment.findFirst({ where: { accountId: coiii.id, permissionGroup: "COIII", facilityId: SAGUARO_ID, status: "ACTIVE" }, select: { id: true } });
  if (!assignment) fail("The preview's Saguaro COIII has no active assignment.");
  if (await db.applicationReviewAuthorization.count({ where: { assignmentId: assignment.id, revokedAt: null } })) return;
  const station = await api.newContext();
  try {
    const request = station.request;
    if ((await helpers.statusOf(await helpers.postForm(request, urls.doc, "/workstation/authorize", { secret: state.workstationSecret }, "/workstation"))) !== 303) fail("The supervisor's DOC browser couldn't be authorized.");
    await helpers.signInProfessional(station, urls.doc, state.people.supervisor);
    const coverage = `/staff/coverage/${SAGUARO_ID}`;
    expectOk(await submit(request, urls.doc, coverage, `${coverage}/assignments/${assignment.id}/authorize-application-review`, { reason: APPLICATION_REVIEW_REASON }), "Authorizing the COIII to review applications");
    await submit(request, urls.doc, "/professional", "/professional/sign-out").catch(() => {});
    await request.post(urls.doc + "/workstation/revoke", { form: { secret: state.workstationSecret }, maxRedirects: 0 }).then((r) => r.dispose());
  } finally {
    await station.close();
  }
}

// 3. A reviewed Canyon Path form, through the provider and reviewer pages. `progress.formVersionId` names a version this
// step started earlier; it is resumed. Returns a note when an open form someone else started is left alone.
async function publishExampleForm({ db, urls, state, api, helpers, progress, record }) {
  const versions = await db.applicationFormVersion.findMany({ where: { programLocationId: CANYON_LOCATION }, select: { id: true, status: true, versionNumber: true } });
  if (versions.some((v) => v.status === "PUBLISHED")) return null;
  let open = versions.find((v) => v.status === "DRAFT" || v.status === "IN_REVIEW");
  if (open && open.id !== progress.formVersionId) {
    return open.status === "IN_REVIEW"
      ? `Canyon Path's application form draft ${open.versionNumber} is waiting for review. Choose Reviewer to publish it, then Participant can start an application.`
      : `Canyon Path's application form draft ${open.versionNumber} isn't submitted yet. Finish it under Provider, submit it, then publish it as Reviewer.`;
  }
  const formPath = `/provider/programs/${CANYON_PROGRAM}/forms/${CANYON_LOCATION}`;
  if (!open || open.status === "DRAFT") {
    const editor = api.context("editor");
    await helpers.signInProfessional(editor, urls.web, state.people.editor, state.people.editor.setupKey);
    if (!open) {
      expectOk(await submit(editor.request, urls.web, formPath, `${formPath}/start`), "Starting the example form");
      open = await db.applicationFormVersion.findFirst({ where: { programLocationId: CANYON_LOCATION, status: "DRAFT" }, select: { id: true, status: true } });
      if (!open) fail("The example form didn't start.");
      await record({ formVersionId: open.id });
    }
    // Only the example questions not already on the draft (an interrupted run may have added some).
    const present = new Set((await db.applicationFormQuestion.findMany({ where: { formVersionId: open.id }, select: { prompt: true } })).map((q) => q.prompt));
    for (const question of EXAMPLE_QUESTIONS.filter((q) => !present.has(q.prompt))) {
      expectOk(await submit(editor.request, urls.web, formPath, `${formPath}/questions`, question), "Adding an example question");
    }
    expectOk(await submit(editor.request, urls.web, formPath, `${formPath}/submit`, { attest: "yes" }), "Submitting the example form");
    await submit(editor.request, urls.web, "/provider", "/professional/sign-out").catch(() => {});
  }
  const version = await db.applicationFormVersion.findFirst({ where: { id: open.id, status: "IN_REVIEW" }, select: { id: true } });
  if (!version) fail("The example form didn't reach review.");
  const reviewer = api.context("reviewer");
  await helpers.signInProfessional(reviewer, urls.web, state.people.reviewer, state.people.reviewer.setupKey);
  const reviewPage = `/provider/form-reviews/${version.id}`;
  expectOk(await submit(reviewer.request, urls.web, reviewPage, `${reviewPage}/publish`, {
    check_EXACT_QUESTIONS: "yes", check_NOT_SENSITIVE: "yes", check_HOUSING_PURPOSE: "yes",
  }), "Publishing the example form");
  await submit(reviewer.request, urls.web, "/provider/form-reviews", "/professional/sign-out").catch(() => {});
  return null;
}

// What is off now that the example needs, in words (after every step is done).
async function currentlyOff(db) {
  const off = [];
  const facility = await db.facility.findUnique({ where: { id: SAGUARO_ID }, select: { applicationsEnabled: true } });
  const place = await db.programLocation.findUnique({ where: { id: CANYON_LOCATION }, select: { applicationsEnabled: true, participationStatus: true } });
  const capability = await db.participantCapability.findUnique({ where: { participantProfileId_facilityId: { participantProfileId: C_PROFILE, facilityId: SAGUARO_ID } }, select: { applicationsEnabled: true } });
  if (!facility?.applicationsEnabled) off.push("the Saguaro facility's application setting");
  if (!place?.applicationsEnabled || place.participationStatus !== "PARTICIPATING") off.push("Canyon Path's application setting");
  if (!capability?.applicationsEnabled) off.push("Participant C's application permission");
  if (!await db.applicationFormVersion.count({ where: { programLocationId: CANYON_LOCATION, status: "PUBLISHED" } })) off.push("Canyon Path's published application form");
  return off;
}
const list = (items) => (items.length < 3 ? items.join(" and ") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

// 5. The intake account. Enrollment is done through ordinary pages only; credentials are recorded in the private state.
async function enrollIntakeAccount({ db, urls, state, savePerson }) {
  const have = await db.account.findUnique({ where: { organizationalEmail: INTAKE_PERSON.email }, select: { id: true } });
  const assignment = have && await db.accessAssignment.findFirst({ where: { accountId: have.id, permissionGroup: "INTAKE_STAFF", status: "ACTIVE" }, select: { id: true } });
  if (assignment && state.people.intake?.setupKey) return;
  if (have && !state.people.intake?.setupKey) fail("The intake account exists but its credentials weren't recorded, so it can't be reused. It was left as it is.");
  if (have) fail("The intake account exists but doesn't hold intake access yet. It was left as it is.");
  await enrollIntake({
    web: urls.web, presenterKey: state.presenterKey, manager: state.people.manager, reviewer: state.people.reviewer,
    record: async (details) => savePerson(details),
  });
}

export const EXAMPLE_STEPS = Object.freeze(["channels", "permission", "review", "form", "intake"]);

// The steps an earlier launcher (which kept no record) finished, read from what it left in the database. Its steps ran
// in order (settings, then permission, then form) and each left a fictional trace except the settings:
// - permission: Participant C's application permission turned on with this preparation's fictional reason;
// - form: a Canyon Path form version holding the example's questions, drafted by this preparation's editor flow.
// A COIII delegation with the same reason shows the permission step at least started, so the settings step had finished.
// Nothing here writes. Read-only; returns the adopted steps in order.
export async function adoptEarlierSetup(db) {
  const permission = await db.participantCapabilityChange.count({
    where: { reason: REASON, applicationsEnabled: true, previousApplicationsEnabled: false, capability: { participantProfileId: C_PROFILE, facilityId: SAGUARO_ID } },
  }) > 0;
  const form = await db.applicationFormQuestion.count({
    where: { prompt: EXAMPLE_QUESTIONS[0].prompt, formVersion: { programLocationId: CANYON_LOCATION } },
  }) > 0;
  const delegation = await db.capabilityDelegation.count({ where: { facilityId: SAGUARO_ID, delegationReason: REASON } }) > 0;
  const adopted = new Set();
  if (permission || form || delegation) adopted.add("channels");
  if (permission || form) adopted.add("permission");
  // The form step is not adopted: it only adds a form when none exists, and it already leaves an unfinished one alone.
  return EXAMPLE_STEPS.filter((step) => adopted.has(step));
}

// Makes the example ready. `api` is the preview browser's { context(id), workstation(), newContext() } and `helpers` its
// sign-in and form helpers (scripts/lib/workspace-browser.js). `progress` is what earlier launches recorded
// ({ done: [step...], formVersionId, adopted }), or null when this folder has no record yet, and `record(patch)` saves
// more of it; a step is recorded as done only after it finishes (or is adopted from an earlier launcher's folder). Returns { ready, message } for the overview page; a step that can't finish leaves everything done so far in
// place, unrecorded steps are tried again at the next launch, and the message says what is missing.
export async function prepareApplicationExample({ db, urls, state, api, helpers, progress = null, record = async () => {}, savePerson = async () => {}, say = () => {} }) {
  const done = new Set(progress?.done ?? []);
  const finish = async (step) => {
    done.add(step);
    await record({ done: EXAMPLE_STEPS.filter((s) => done.has(s)) });
  };
  try {
    if (progress === null) {
      // No record: an earlier launcher's folder (adopt what it finished) or a new one (nothing to adopt). Either way the
      // record exists from here on, before any step runs.
      const adopted = await adoptEarlierSetup(db);
      for (const step of adopted) done.add(step);
      await record({ done: EXAMPLE_STEPS.filter((s) => done.has(s)), adopted });
      progress = {};
    }
    if (EXAMPLE_STEPS.some((step) => !done.has(step))) {
      say("Preparing the fictional application example (only what isn't done yet; nothing is reset)…");
      if (!done.has("channels")) { await enableChannels(db); await finish("channels"); }
      if (!done.has("permission")) { await enablePermission({ db, urls, state, api, helpers }); await finish("permission"); }
      if (!done.has("review")) { await authorizeApplicationReview({ db, urls, state, api, helpers }); await finish("review"); }
      if (!done.has("form")) {
        const pending = await publishExampleForm({ db, urls, state, api, helpers, progress, record });
        if (pending) return { ready: false, message: pending };
        await finish("form");
      }
      if (!done.has("intake")) { await enrollIntakeAccount({ db, urls, state, savePerson }); await finish("intake"); }
    }
    const off = await currentlyOff(db);
    if (off.length) {
      return { ready: false, message: `The application example was prepared earlier. Since then, ${list(off)} ${off.length === 1 ? "was" : "were"} turned off or changed. The preview leaves ${off.length === 1 ? "it" : "them"} as ${off.length === 1 ? "it is" : "they are"}, so Participant can't start a new application until ${off.length === 1 ? "it is" : "they are"} turned back on. Existing drafts can still be opened.` };
    }
    return { ready: true, message: "The fictional application example is ready." };
  } catch (error) {
    const message = error instanceof ExampleProblem ? error.message : "A preparation step didn't finish.";
    return { ready: false, message: `The application example isn't ready: ${message} It will continue from there at the next launch. Other workspaces still work.` };
  }
}

// The preview's `prepare` hook for openWorkspaceBrowser: prepareApplicationExample on the rehearsal's database, with this
// preview's recorded progress, saved into its private state as each step finishes. `onResult` receives { ready, message }.
export function previewPreparation({ rehearsal, state, say = () => {}, helpers = { postForm, statusOf, signInProfessional, signInParticipant }, onResult = () => {} }) {
  return async (api) => {
    const result = await prepareApplicationExample({
      db: rehearsal.db, urls: rehearsal.urls, state, api, helpers, say,
      progress: state.applicationExample ?? null,
      savePerson: async (details) => {
        state.people.intake = { ...state.people.intake, ...details };
        writeState(rehearsal.paths, state);
      },
      record: async (patch) => {
        state.applicationExample = { ...state.applicationExample, ...patch };
        writeState(rehearsal.paths, state);
      },
    });
    say(result.message);
    onResult(result);
    return result;
  };
}
