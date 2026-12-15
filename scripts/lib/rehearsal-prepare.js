// First-time offscreen preparation of the local three-workspace rehearsal (deployment plan H7). It runs once, against
// a rehearsal folder whose fictional baseline the H4 initialization has just created, while both hosted entries are
// already serving. Every step goes through the ordinary hosted pages over HTTP, as separate simulated browser
// profiles would (scripts/lib/form-client.js):
//
// 1. The presenter opens the simulated mailbox on the web entry with the web service's presenter key (H5).
// 2. The first administrator signs in on the web entry and completes real authenticator setup (D2).
// 3. The administrator invites the Saguaro supervisor; the invitee redeems the simulated link on the web entry and
//    chooses a passphrase; the administrator records fictional verification and approves.
// 4. The presenter authorizes a DOC browser with the DOC service's setup secret (H3). The supervisor signs in there,
//    invites the Saguaro COIII and approves them after the COIII redeems their link on the web entry. The grant is then
//    revoked, so no prepared browser stays authorized.
// 5. The administrator invites the designated SteadRoute reviewer, who completes authenticator setup. The reviewer
//    invites the Canyon Path manager, who completes authenticator setup and invites the Canyon Path listing editor; the
//    reviewer verifies the editor and the manager grants the verified role. The editor completes authenticator setup.
//    Both provider roles cover the whole Canyon Path organization, so they cover Canyon Path Residence and any program
//    the manager records later (the first-listing walkthrough in docs/BUILD_STATUS.md).
// 6. Every prepared session signs out.
//
// Nothing here writes to the database directly, bypasses a permission, consent or review rule, or touches Participant
// C, who stays pending for the live staff-assisted activation (H6). Approvals record evidence that says plainly that no
// real verification happened. Passphrases are generated here, and authenticator setup keys and recovery codes are read
// from the pages the person would see; `record` stores them in the rehearsal's private, untracked folder. Nothing is
// logged or printed.
import { randomInt } from "node:crypto";
import { Secret, TOTP } from "otpauth";
import * as fixtures from "../../prisma/seed-data.js";
import { facilityChoiceKey, organizationChoiceKey } from "../../src/services.js";
import { isCommonPassword } from "../../src/auth/password-policy.js";
import { validProfessionalPassword } from "../../src/auth/secrets.js";
import { ADMINISTRATOR_EMAIL } from "./hosted-init.js";
import { formClient, formValue, pageText } from "./form-client.js";

const SAGUARO = fixtures.ids.facilities.saguaro;
const CANYON_ORGANIZATION = fixtures.ids.organizations.canyon;

// The rehearsal's people. `live` marks the accounts the presenter uses on screen; the others exist only because the
// ordinary enrollment chain needs them (an administrator invites supervisors and reviewers, a supervisor invites COIIIs,
// a reviewer invites provider managers, and a manager invites listing editors).
export const REHEARSAL_PEOPLE = Object.freeze({
  coiii: Object.freeze({ label: "Saguaro COIII", email: "rehearsal.coiii@fictional-demo.example", name: "Fictional Saguaro COIII", entry: "doc", authenticator: false, live: true }),
  editor: Object.freeze({ label: "Canyon Path listing editor (whole organization)", email: "rehearsal.editor@fictional-demo.example", name: "Fictional Canyon Path Editor", entry: "web", authenticator: true, live: true }),
  reviewer: Object.freeze({ label: "Designated SteadRoute reviewer", email: "rehearsal.reviewer@fictional-demo.example", name: "Fictional SteadRoute Reviewer", entry: "web", authenticator: true, live: true }),
  administrator: Object.freeze({ label: "First administrator (setup only)", email: ADMINISTRATOR_EMAIL, name: "Fictional administrator (H4 baseline)", entry: "web", authenticator: true, live: false }),
  supervisor: Object.freeze({ label: "Saguaro supervisor (setup only)", email: "rehearsal.supervisor@fictional-demo.example", name: "Fictional Saguaro Supervisor", entry: "doc", authenticator: false, live: false }),
  manager: Object.freeze({ label: "Canyon Path manager (whole organization; records new programs)", email: "rehearsal.manager@fictional-demo.example", name: "Fictional Canyon Path Manager", entry: "web", authenticator: true, live: true }),
});

// Recorded on every approval made here, so the enrollment history says what happened.
export const PREPARATION_EVIDENCE = Object.freeze({
  evidence: "Fictional local rehearsal preparation (automated offscreen setup). No real identity, employment or authority verification was performed.",
  contact: "Fictional office (simulated; nobody was contacted)",
});

const WORDS = ["amber", "anchor", "apron", "basil", "beacon", "bramble", "canyon", "cedar", "cobalt", "compass", "copper", "crane",
  "desert", "ember", "fennel", "fern", "garnet", "glacier", "harbor", "hazel", "heron", "indigo", "juniper", "kestrel",
  "lantern", "linen", "maple", "meadow", "mesa", "nectar", "nutmeg", "ocher", "olive", "orchard", "pebble", "pinyon",
  "quartz", "quill", "raven", "ridge", "saffron", "sage", "signal", "sparrow", "summit", "tamarack", "thistle", "timber",
  "topaz", "tundra", "umber", "valley", "velvet", "willow", "wren", "yarrow", "zephyr", "acorn", "birch", "clover",
  "dune", "falcon", "granite", "hollow"];

// A typeable fictional passphrase: four random words and three digits, 12 to 64 characters, not a common password.
export function newPassphrase() {
  for (;;) {
    const words = Array.from({ length: 4 }, () => WORDS[randomInt(WORDS.length)]);
    const phrase = `${words.join("-")}-${String(randomInt(1000)).padStart(3, "0")}`;
    if (validProfessionalPassword(phrase) && !isCommonPassword(phrase)) return phrase;
  }
}

// The current six-digit code for an authenticator setup key, as an authenticator app computes it.
export function authenticatorCode(setupKey, time = Date.now()) {
  return new TOTP({ secret: Secret.fromBase32(setupKey.replaceAll(" ", "")), algorithm: "SHA1", digits: 6, period: 30 }).generate({ timestamp: +time });
}
// Whole seconds left in the current 30-second step.
export const codeSecondsLeft = (time = Date.now()) => 30 - Math.floor((+time % 30000) / 1000);

export class PreparationFailed extends Error {
  constructor(step, detail) {
    super(`${step}: ${detail}`);
    this.name = "PreparationFailed";
    this.step = step;
  }
}

const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const setupKeyOf = (html) => /<code id="authenticator-setup-key">([^<]+)<\/code>/.exec(html)?.[1]?.replaceAll(" ", "") ?? null;
const recoveryCodesOf = (html) => [...html.matchAll(/<li><code>([^<]+)<\/code><\/li>/g)].map((m) => m[1]);

// `web` and `doc` are the two entries' base URLs. `adminPassword` is the H4 administrator's passphrase. `record(key,
// details)` stores one person's credentials as soon as they exist. `wait(ms)` lets a sign-in move to a fresh
// authenticator time step when needed.
// The ordinary-page steps shared by the first preparation and the later one-at-a-time enrollments (the preview's intake
// account): each goes through the hosted pages over HTTP, as a person's own browser profile would.
function enrollmentTools({ web, doc, wait }) {
  const step = async (name, work) => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof PreparationFailed) throw error;
      throw new PreparationFailed(name, `${error?.name ?? "Error"}${error?.code ? ` (${error.code})` : ""}`);
    }
  };
  const expect = (name, condition, detail) => {
    if (!condition) throw new PreparationFailed(name, detail);
  };

  // Each professional's own browser profile on the entry they use.
  async function signInWeb(person, password) {
    const name = `${person.label}: web sign-in with authenticator setup`;
    return step(name, async () => {
      const b = formClient(web);
      const page = await b.get("/professional/sign-in");
      const started = await b.post("/professional/sign-in", { csrf: formValue(page.html, "/professional/sign-in") ?? "none", email: person.email, password });
      expect(name, started.status === 303 && started.location === "/professional/factor", `sign-in answered ${started.status}`);
      const factor = await b.get("/professional/factor");
      const setupKey = setupKeyOf(factor.html);
      expect(name, setupKey, "the authenticator setup key was not shown (was this account already set up?)");
      // A code from a step that has almost ended can expire in transit; wait for the next step instead.
      if (codeSecondsLeft() < 3) await wait(codeSecondsLeft() * 1000 + 200);
      const done = await b.post("/professional/factor", { csrf: formValue(factor.html, "/professional/factor") ?? "none", method: "authenticator", code: authenticatorCode(setupKey) });
      expect(name, done.status === 200, `authenticator confirmation answered ${done.status}`);
      const recoveryCodes = recoveryCodesOf(done.html);
      expect(name, recoveryCodes.length > 0, "no recovery codes were shown");
      return { browser: b, setupKey, recoveryCodes };
    });
  }
  // A person whose authenticator is already set up: the password, then a current code from the recorded setup key. Returns the browser.
  async function signInKnown(person, password, setupKey) {
    const name = `${person.label}: web sign-in`;
    return step(name, async () => {
      const b = formClient(web);
      const page = await b.get("/professional/sign-in");
      const started = await b.post("/professional/sign-in", { csrf: formValue(page.html, "/professional/sign-in") ?? "none", email: person.email, password });
      expect(name, started.status === 303 && started.location === "/professional/factor", `sign-in answered ${started.status}`);
      const factor = await b.get("/professional/factor");
      if (codeSecondsLeft() < 3) await wait(codeSecondsLeft() * 1000 + 200);
      const submit = () => b.post("/professional/factor", { csrf: formValue(factor.html, "/professional/factor") ?? "none", method: "authenticator", code: authenticatorCode(setupKey) });
      let done = await submit();
      // A code already used in this 30-second step (an earlier sign-in by the same person) is refused as a replay; the next step's code is not.
      if (done.status === 401) { await wait(codeSecondsLeft() * 1000 + 200); done = await submit(); }
      expect(name, done.status === 303, `the authenticator code answered ${done.status}`);
      return b;
    });
  }
  async function signInDoc(b, person, password) {
    const name = `${person.label}: DOC sign-in`;
    return step(name, async () => {
      const page = await b.get("/professional/sign-in");
      expect(name, page.status === 200, `the DOC sign-in page answered ${page.status}`);
      const started = await b.post("/professional/sign-in", { csrf: formValue(page.html, "/professional/sign-in") ?? "none", email: person.email, password });
      expect(name, started.status === 303 && started.location === "/professional", `sign-in answered ${started.status}`);
    });
  }
  async function signOut(b, label) {
    const name = `${label}: sign-out`;
    return step(name, async () => {
      // A person with one workspace is sent straight to it; follow those same-site redirects to the page itself.
      let home = await b.get("/professional");
      for (let hops = 0; hops < 3 && home.status === 303 && home.location?.startsWith("/"); hops += 1) home = await b.get(home.location);
      const csrf = formValue(home.html, "/professional/sign-out");
      expect(name, csrf, "the workspace offered no sign-out form");
      const out = await b.post("/professional/sign-out", { csrf });
      expect(name, [200, 303].includes(out.status), `sign-out answered ${out.status}`);
    });
  }
  async function invite(b, inviter, person, choice) {
    const name = `${inviter}: invite the ${person.label}`;
    return step(name, async () => {
      const manage = await b.get("/professional/access/manage");
      expect(name, manage.status === 200, `enrollment management answered ${manage.status}`);
      const csrf = formValue(manage.html, "/professional/access/invite");
      expect(name, csrf && manage.html.includes(`value="${choice}"`), "the invitation form does not offer this role");
      const sent = await b.post("/professional/access/invite", { csrf, email: person.email, name: person.name, choice });
      expect(name, sent.status === 200 && /fictional mailbox/.test(pageText(sent.html)), `the invitation answered ${sent.status}`);
    });
  }
  // The presenter opens the newest message for the recipient and reads its manual code.
  async function invitationCode(presenter, person) {
    const name = `Presenter mailbox: the ${person.label}'s invitation`;
    return step(name, async () => {
      const box = await presenter.get("/demo-presenter/mailbox");
      expect(name, box.status === 200, `the mailbox answered ${box.status}`);
      const row = new RegExp(`href="/demo-presenter/mailbox/([0-9a-f-]{36})">Invitation for ${escape(person.email)}</a>`).exec(box.html);
      expect(name, row, "no invitation is listed for this recipient");
      const message = await presenter.get(`/demo-presenter/mailbox/${row[1]}`);
      const code = /Manual code: <code>([A-Za-z0-9_-]{43})<\/code>/.exec(message.html)?.[1];
      expect(name, message.status === 200 && code, "the message shows no usable code");
      return code;
    });
  }
  // The invitee's own browser on the web entry: the account link page with the manual code, then a passphrase.
  async function redeem(person, code, password) {
    const name = `${person.label}: redeem the account link`;
    return step(name, async () => {
      const b = formClient(web);
      const page = await b.get("/professional/access/redeem");
      const done = await b.post("/professional/access/redeem", { csrf: formValue(page.html, "/professional/access/redeem") ?? "none", token: code, password, confirmation: password });
      expect(name, done.status === 200, `redemption answered ${done.status}`);
    });
  }
  async function approve(b, decider, person) {
    const name = `${decider}: approve the ${person.label}`;
    return step(name, async () => {
      const manage = await b.get("/professional/access/manage");
      const id = new RegExp(`<p>${escape(person.email)} · [^<]*</p>[\\s\\S]*?name="id" value="([^"]+)"`).exec(manage.html)?.[1];
      const csrf = formValue(manage.html, "/professional/access/review");
      expect(name, id && csrf, "the case is not listed for this decider");
      const done = await b.post("/professional/access/review", { csrf, id, decision: "approve", ...PREPARATION_EVIDENCE });
      expect(name, done.status === 200 && /Decision recorded/.test(pageText(done.html)), `the decision answered ${done.status}`);
    });
  }
  return { step, expect, signInWeb, signInKnown, signInDoc, signOut, invite, invitationCode, redeem, approve };
}

export async function prepareRehearsal({ web, doc, presenterKey, workstationSecret, adminPassword, record, phrase = newPassphrase, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  const { step, expect, signInWeb, signInDoc, signOut, invite, invitationCode, redeem, approve } = enrollmentTools({ web, doc, wait });
  // Invite, read the simulated message, redeem with a new passphrase and record it.
  async function enroll(key, inviter, b, choice) {
    const person = REHEARSAL_PEOPLE[key];
    const password = phrase();
    await invite(b, inviter, person, choice);
    await redeem(person, await invitationCode(presenter, person), password);
    await record(key, { email: person.email, password });
    return password;
  }

  const presenter = formClient(web);
  await step("Presenter mailbox: sign in with the presenter key", async () => {
    const opened = await presenter.post("/demo-presenter/session", { key: presenterKey });
    expect("Presenter mailbox: sign in with the presenter key", opened.status === 303, `the key was answered ${opened.status}`);
  });

  // The H4 administrator: authenticator setup on first web sign-in.
  const admin = await signInWeb(REHEARSAL_PEOPLE.administrator, adminPassword);
  await record("administrator", { email: ADMINISTRATOR_EMAIL, password: adminPassword, setupKey: admin.setupKey, recoveryCodes: admin.recoveryCodes });

  // Saguaro supervisor (invited on web), then the Saguaro COIII (invited by the supervisor at a DOC browser).
  const supervisorPassword = await enroll("supervisor", "Administrator", admin.browser, facilityChoiceKey("SUPERVISOR", SAGUARO));
  await approve(admin.browser, "Administrator", REHEARSAL_PEOPLE.supervisor);
  const station = formClient(doc);
  await step("DOC workstation: authorize the preparation browser", async () => {
    const granted = await station.post("/workstation/authorize", { secret: workstationSecret });
    expect("DOC workstation: authorize the preparation browser", granted.status === 303, `authorization answered ${granted.status}`);
  });
  await signInDoc(station, REHEARSAL_PEOPLE.supervisor, supervisorPassword);
  await enroll("coiii", "Saguaro supervisor", station, facilityChoiceKey("COIII", SAGUARO));
  await approve(station, "Saguaro supervisor", REHEARSAL_PEOPLE.coiii);
  await signOut(station, "Saguaro supervisor");
  await step("DOC workstation: revoke the preparation browser", async () => {
    const revoked = await station.post("/workstation/revoke", { secret: workstationSecret });
    expect("DOC workstation: revoke the preparation browser", revoked.status === 200, `revocation answered ${revoked.status}`);
  });

  // Designated reviewer, then the Canyon Path manager and listing editor.
  const reviewerPassword = await enroll("reviewer", "Administrator", admin.browser, "DESIGNATED_REVIEWER");
  await approve(admin.browser, "Administrator", REHEARSAL_PEOPLE.reviewer);
  const reviewer = await signInWeb(REHEARSAL_PEOPLE.reviewer, reviewerPassword);
  await record("reviewer", { setupKey: reviewer.setupKey, recoveryCodes: reviewer.recoveryCodes });
  const managerPassword = await enroll("manager", "Reviewer", reviewer.browser, organizationChoiceKey("PROVIDER_MANAGER", CANYON_ORGANIZATION));
  await approve(reviewer.browser, "Reviewer", REHEARSAL_PEOPLE.manager);
  const manager = await signInWeb(REHEARSAL_PEOPLE.manager, managerPassword);
  await record("manager", { setupKey: manager.setupKey, recoveryCodes: manager.recoveryCodes });
  const editorPassword = await enroll("editor", "Canyon Path manager", manager.browser, organizationChoiceKey("LISTING_EDITOR", CANYON_ORGANIZATION));
  await approve(reviewer.browser, "Reviewer", REHEARSAL_PEOPLE.editor);
  await approve(manager.browser, "Canyon Path manager", REHEARSAL_PEOPLE.editor);
  const editor = await signInWeb(REHEARSAL_PEOPLE.editor, editorPassword);
  await record("editor", { setupKey: editor.setupKey, recoveryCodes: editor.recoveryCodes });

  for (const [b, label] of [[editor.browser, "Canyon Path editor"], [manager.browser, "Canyon Path manager"], [reviewer.browser, "Reviewer"], [admin.browser, "Administrator"]]) {
    await signOut(b, label);
  }
  await step("Presenter mailbox: sign out", async () => {
    const out = await presenter.post("/demo-presenter/sign-out", {});
    expect("Presenter mailbox: sign out", out.status === 200, `sign-out answered ${out.status}`);
  });
}

// The preview's fictional Canyon Path intake account (INTAKE_STAFF for the whole Canyon Path organization). It is not part of
// REHEARSAL_PEOPLE, so a rehearsal folder prepared before it existed is still complete; the preview adds it once, later.
export const INTAKE_PERSON = Object.freeze({ label: "Canyon Path intake staff (whole organization)", email: "rehearsal.intake@fictional-demo.example", name: "Fictional Canyon Path Intake Staff", entry: "web", authenticator: true, live: true });

// Enrolls that account through the ordinary pages, exactly as the listing editor is: the signed-in manager invites it, the
// invitee redeems the simulated link with a new passphrase, the designated reviewer verifies it and the manager grants the
// role, and the invitee completes authenticator setup. `manager` and `reviewer` are the rehearsal's recorded people (email,
// passphrase, authenticator setup key). `record(details)` stores the new person's credentials as soon as they exist.
// Nothing is written to the database directly, and no permission or review rule is bypassed.
export async function enrollIntake({ web, presenterKey, manager, reviewer, record, phrase = newPassphrase, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  const { step, expect, signInWeb, signInKnown, signOut, invite, invitationCode, redeem, approve } = enrollmentTools({ web, doc: null, wait });
  const presenter = formClient(web);
  await step("Presenter mailbox: sign in with the presenter key", async () => {
    expect("Presenter mailbox: sign in with the presenter key", (await presenter.post("/demo-presenter/session", { key: presenterKey })).status === 303, "the presenter key was not accepted");
  });
  const password = phrase();
  const managerIn = await signInKnown(REHEARSAL_PEOPLE.manager, manager.password, manager.setupKey);
  await invite(managerIn, "Canyon Path manager", INTAKE_PERSON, organizationChoiceKey("INTAKE_STAFF", CANYON_ORGANIZATION));
  await redeem(INTAKE_PERSON, await invitationCode(presenter, INTAKE_PERSON), password);
  await record({ email: INTAKE_PERSON.email, password });
  const reviewerIn = await signInKnown(REHEARSAL_PEOPLE.reviewer, reviewer.password, reviewer.setupKey);
  await approve(reviewerIn, "Reviewer", INTAKE_PERSON);
  await approve(managerIn, "Canyon Path manager", INTAKE_PERSON);
  const intake = await signInWeb(INTAKE_PERSON, password);
  await record({ setupKey: intake.setupKey, recoveryCodes: intake.recoveryCodes });
  for (const [b, label] of [[intake.browser, "Canyon Path intake"], [managerIn, "Canyon Path manager"], [reviewerIn, "Reviewer"]]) await signOut(b, label);
  await step("Presenter mailbox: sign out", async () => {
    expect("Presenter mailbox: sign out", (await presenter.post("/demo-presenter/sign-out", {})).status === 200, "sign-out failed");
  });
}
