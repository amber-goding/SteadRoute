import { ids } from "../prisma/seed-data.js";
import { address } from "./enrollment-fixture.js";

// A fictional Canyon Path provider team for the listing-draft tests: a designated reviewer, a manager, two listing
// editors and intake staff, enrolled through the real invitation, verification and grant flow.
export const keyOf = (role, program = ids.programs.canyon) => `${role}-${program}`;

export async function team(w) {
  const reviewer = await w.onboard(w.admin.session, address("reviewer.drafts"), "DESIGNATED_REVIEWER", "Fictional Draft Reviewer");
  const manager = await w.onboard(reviewer.session, address("manager.drafts"), keyOf("PROVIDER_MANAGER"), "Fictional Draft Manager");
  const enroll = async (email, role, name) => {
    const pending = await w.invite(manager.session, email, keyOf(role), name);
    await w.approve(reviewer.session, pending.id);
    await w.approve(manager.session, pending.id);
    return { ...pending, ...await w.login(email, pending.password) };
  };
  const editor = await enroll(address("editor.drafts"), "LISTING_EDITOR", "Fictional Editor One");
  const editor2 = await enroll(address("editor2.drafts"), "LISTING_EDITOR", "Fictional Editor Two");
  const intake = await enroll(address("intake.drafts"), "INTAKE_STAFF", "Fictional Intake One");
  return { reviewer, manager, editor, editor2, intake, enroll };
}

