// The one-click preview's fictional application example across restarts (scripts/lib/preview-application.js): a new
// rehearsal folder in the system temporary directory, the real rehearsal (one process, both hosted entries, one PGlite
// database), the preview's browser contexts in headless Chrome and the same preparation hook the launcher uses.
//
// 1. First launch, interrupted: the editor's sign-in fails (a labeled test substitute for the one helper), so the form
//    step doesn't finish. The settings, permission and application review authority steps are done and recorded; the form step is not.
// 2. Second launch: the form step resumes and finishes, then the intake account is enrolled; everything is recorded.
// 3. Between launches, Canyon Path's application setting is turned off (directly: no management screen exists) and the
//    Saguaro COIII turns Participant C's application permission off through the ordinary DOC page.
// 4. Third launch: nothing is turned back on, nothing is written, and the overview says what is off.
// 5. The earlier launcher's folder: the Saguaro facility setting is turned off too, and the setup record is removed from
//    the private state (the earlier launcher kept none; the database holds the same traces it left). Fourth launch: the
//    finished setup is adopted from those traces, nothing is turned back on or written, and the record says it was adopted.
// Everything is fictional; nothing leaves 127.0.0.1.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { request as playwrightRequest } from "playwright-core";
import * as fixtures from "../../prisma/seed-data.js";
import { readState, startRehearsal, writeState } from "../../scripts/lib/rehearsal.js";
import { openWorkspaceBrowser, postForm, signInParticipant, signInProfessional, statusOf } from "../../scripts/lib/workspace-browser.js";
import { CANYON_LOCATION, hiddenFields, previewPreparation } from "../../scripts/lib/preview-application.js";

const { ids } = fixtures;
const SAGUARO = ids.facilities.saguaro;
const C_PROFILE = fixtures.participantProfiles.find((p) => p.accountId === ids.accounts.participantC).id;

async function launch(dir, helpers) {
  const rehearsal = await startRehearsal({ dataDir: dir, webPort: 0, docPort: 0 });
  try {
    const state = readState(rehearsal.paths);
    let result = null;
    const preview = await openWorkspaceBrowser({
      urls: rehearsal.urls, state, headless: true,
      prepare: previewPreparation({ rehearsal, state, ...(helpers && { helpers }), onResult: (value) => { result = value; } }),
    });
    return { rehearsal, result, close: async () => { await preview.browser.close(); await rehearsal.stop(); } };
  } catch (error) {
    await rehearsal.stop();
    throw error;
  }
}

// What the example depends on, read from the preview database.
async function snapshot(db) {
  const [facility, place, capability, forms, changes, delegations] = await Promise.all([
    db.facility.findUnique({ where: { id: SAGUARO }, select: { applicationsEnabled: true } }),
    db.programLocation.findUnique({ where: { id: CANYON_LOCATION }, select: { applicationsEnabled: true } }),
    db.participantCapability.findUnique({ where: { participantProfileId_facilityId: { participantProfileId: C_PROFILE, facilityId: SAGUARO } }, select: { applicationsEnabled: true, revision: true } }),
    db.applicationFormVersion.findMany({ where: { programLocationId: CANYON_LOCATION }, select: { id: true, status: true }, orderBy: { versionNumber: "asc" } }),
    db.participantCapabilityChange.count({ where: { capability: { participantProfileId: C_PROFILE } } }),
    db.capabilityDelegation.count(),
  ]);
  return { saguaro: facility.applicationsEnabled, canyon: place.applicationsEnabled, permission: capability?.applicationsEnabled ?? false, revision: capability?.revision ?? 0, forms, changes, delegations };
}

describe("browser: the preview's application example across restarts", () => {
  it("prepares once, resumes an interrupted setup, and keeps a setting and Participant C's permission off after they are turned off", { timeout: 900000 }, async (t) => {
    const dir = mkdtempSync(path.join(tmpdir(), "steadroute-preview-example-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));

    // 1. Interrupted: the editor can't sign in, so the form step stops before anything is started.
    const failingHelpers = {
      postForm, statusOf, signInParticipant, signInProfessional: async (context, origin, person, setupKey) => {
        if (setupKey && person.email.startsWith("rehearsal.editor")) throw new Error("Fictional test interruption: editor sign-in unavailable");
        return signInProfessional(context, origin, person, setupKey);
      },
      signInParticipant,
    };
    let run = await launch(dir, failingHelpers);
    try {
      assert.equal(run.result.ready, false);
      assert.match(run.result.message, /isn't ready: A preparation step didn't finish\. It will continue from there at the next launch\./);
      const first = await snapshot(run.rehearsal.db);
      assert.deepEqual([first.saguaro, first.canyon, first.permission, first.forms], [true, true, true, []]);
      assert.deepEqual(readState(run.rehearsal.paths).applicationExample, { done: ["channels", "permission", "review"], adopted: [] }, "a new folder adopts nothing; only finished steps are recorded");
    } finally {
      await run.close();
    }

    // 2. Resumed: the form step finishes; the finished steps don't run again.
    run = await launch(dir);
    let prepared;
    try {
      assert.deepEqual(run.result, { ready: true, message: "The fictional application example is ready." });
      prepared = await snapshot(run.rehearsal.db);
      assert.deepEqual(prepared.forms.map((f) => f.status), ["PUBLISHED"]);
      const recorded = readState(run.rehearsal.paths).applicationExample;
      assert.deepEqual(recorded.done, ["channels", "permission", "review", "form", "intake"]);
      assert.equal(recorded.formVersionId, prepared.forms[0].id);
      // The fifth step enrolled the intake account through the ordinary pages: an active, whole-organization intake assignment.
      assert.equal(await run.rehearsal.db.accessAssignment.count({
        where: { account: { organizationalEmail: "rehearsal.intake@fictional-demo.example" }, permissionGroup: "INTAKE_STAFF", status: "ACTIVE", scopeType: "ORGANIZATION" },
      }), 1);
      assert.ok(readState(run.rehearsal.paths).people.intake.setupKey, "its credentials are recorded in the private state");
      assert.equal(prepared.changes, 1, "C's permission was turned on once");

      // 3. Turned off after setup: Canyon Path's setting directly (no screen exists), C's permission by the COIII.
      await run.rehearsal.db.programLocation.update({ where: { id: CANYON_LOCATION }, data: { applicationsEnabled: false } });
      const state = readState(run.rehearsal.paths);
      const doc = await playwrightRequest.newContext();
      try {
        const station = { request: doc };
        assert.equal(await statusOf(await postForm(doc, run.rehearsal.urls.doc, "/workstation/authorize", { secret: state.workstationSecret }, "/workstation")), 303);
        await signInProfessional(station, run.rehearsal.urls.doc, state.people.coiii);
        const page = `/staff/capabilities/${SAGUARO}/participants/${C_PROFILE}`;
        const shown = await doc.get(run.rehearsal.urls.doc + page);
        const fields = hiddenFields(await shown.text(), `${page}/applications`);
        assert.equal(fields.set, "off", "the page offers to turn the permission off");
        const off = await doc.post(run.rehearsal.urls.doc + `${page}/applications`, { form: { ...fields, reason: "Fictional test: turned off after the preview was prepared" }, maxRedirects: 0 });
        assert.equal(off.status(), 200);
      } finally {
        await doc.dispose();
      }
    } finally {
      await run.close();
    }

    // 4. Restarted: both stay off, nothing is written, and the overview says so.
    run = await launch(dir);
    try {
      const after = await snapshot(run.rehearsal.db);
      assert.deepEqual([after.saguaro, after.canyon, after.permission], [true, false, false]);
      assert.deepEqual([after.forms, after.changes, after.delegations], [prepared.forms, prepared.changes + 1, prepared.delegations], "only the COIII's own change was added");
      assert.equal(run.result.ready, false);
      assert.match(run.result.message, /^The application example was prepared earlier\. Since then, Canyon Path's application setting and Participant C's application permission were turned off or changed\. The preview leaves them as they are/);
      assert.deepEqual(readState(run.rehearsal.paths).applicationExample.done, ["channels", "permission", "review", "form", "intake"]);
      // 5. Also turn the Saguaro facility setting off (directly: no management screen exists).
      await run.rehearsal.db.facility.update({ where: { id: SAGUARO }, data: { applicationsEnabled: false } });
    } finally {
      await run.close();
    }

    // The earlier launcher's folder: same database, no setup record.
    const paths = run.rehearsal.paths;
    const { applicationExample, ...withoutRecord } = readState(paths);
    assert.ok(applicationExample);
    writeState(paths, withoutRecord);
    run = await launch(dir);
    try {
      const adopted = await snapshot(run.rehearsal.db);
      assert.deepEqual([adopted.saguaro, adopted.canyon, adopted.permission], [false, false, false], "nothing is turned back on");
      assert.deepEqual([adopted.forms, adopted.changes, adopted.delegations], [prepared.forms, prepared.changes + 1, prepared.delegations], "nothing is written");
      assert.equal(run.result.ready, false);
      assert.match(run.result.message, /^The application example was prepared earlier. Since then, the Saguaro facility's application setting, Canyon Path's application setting and Participant C's application permission were turned off or changed. The preview leaves them as they are/);
      assert.deepEqual(readState(run.rehearsal.paths).applicationExample, { done: ["channels", "permission", "review", "form", "intake"], adopted: ["channels", "permission"] });
    } finally {
      await run.close();
    }
  });
});
