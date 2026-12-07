// Isolated development runtime. The database is always new and has no network listener.
import { randomBytes, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { PrismaPGlite } from "pglite-prisma-adapter";
import { PrismaClient } from "../../src/generated/prisma/client.ts";
import * as fixtures from "../../prisma/seed-data.js";
import { applyFixtures } from "../../prisma/seed-apply.js";
import { createProfessionalDatabaseStore } from "../../src/auth/professional-database.js";
import { createDatabaseParticipantStore } from "../../src/auth/database-store.js";
import { createProfessionalAuth } from "../../src/auth/professional-auth.js";
import { createProfessionalEnrollment, passwordOnlyDemoAccounts } from "../../src/auth/professional-enrollment.js";
import { createStaffWorkspaces } from "../../src/staff/workspaces.js";
import { createProviderWorkspaces } from "../../src/provider/workspaces.js";
import { hashParticipantPassword, validProfessionalPassword } from "../../src/auth/secrets.js";
import { isCommonPassword } from "../../src/auth/password-policy.js";

function grants() {
  const choices = [];
  for (const role of ["DESIGNATED_REVIEWER", "SENSITIVE_QUESTION_REVIEWER"]) {
    choices.push({ key: role, label: role === "DESIGNATED_REVIEWER" ? "Platform reviewer" : "Sensitive-question reviewer", role, scopeId: null, scopeType: "PLATFORM" });
  }
  for (const facility of fixtures.facilities) {
    for (const role of ["SUPERVISOR", "COIII"]) choices.push({
      key: role + "-" + facility.code, role, label: role + " · " + facility.name, scopeType: "FACILITY", scopeId: facility.id,
    });
  }
  for (const program of fixtures.programs) {
    for (const role of ["PROVIDER_MANAGER", "LISTING_EDITOR", "INTAKE_STAFF"]) choices.push({
      key: role + "-" + program.id, role, label: role.replaceAll("_", " ").toLowerCase() + " · " + program.name,
      scopeType: "PROGRAM", scopeId: program.id, organizationId: program.organizationId,
    });
  }
  return choices;
}
export async function createEnrollmentDemo({ adminPassword, operatorPassword, deliver, clock = () => new Date() }) {
  for (const phrase of [adminPassword, ...(operatorPassword ? [operatorPassword] : [])]) {
    if (!validProfessionalPassword(phrase) || isCommonPassword(phrase)) throw new Error("Choose a demo passphrase of 12 to 64 characters for each configured operator.");
  }
  if (operatorPassword === adminPassword) throw new Error("The independent operator needs a separate passphrase.");
  const engine = await PGlite.create();
  const db = new PrismaClient({ adapter: new PrismaPGlite(engine) });
  const close = async () => { await db.$disconnect(); await engine.close(); };
  try {
    const root = new URL("../../prisma/migrations/", import.meta.url);
    for (const name of (await readdir(root)).filter((name) => /^\d{14}_/.test(name)).sort()) {
      await engine.exec(await readFile(new URL(name + "/migration.sql", root), "utf8"));
    }
    await db.$transaction((tx) => applyFixtures(tx, fixtures), { timeout: 30000 });
    // Facility-wide settings management is not built yet. The local demo sets these fictional facility
    // settings directly so a walkthrough shows both an enabled and a disabled facility setting.
    await db.facility.update({ where: { id: fixtures.ids.facilities.saguaro }, data: { inquiriesEnabled: true, applicationsEnabled: false } });
    await db.facility.update({ where: { id: fixtures.ids.facilities.mesquite }, data: { inquiriesEnabled: true, applicationsEnabled: true } });
    const admin = fixtures.ids.accounts.administrator;
    await db.professionalCredential.create({ data: { accountId: admin, passwordHash: await hashParticipantPassword(adminPassword) } });
    let operatorId = null;
    if (operatorPassword) {
      operatorId = randomUUID();
      const now = clock();
      await db.account.create({ data: { id: operatorId, displayName: "Fictional independent recovery operator", category: "PROFESSIONAL",
        isFictional: true, status: "ACTIVE", emailVerifiedAt: now, activatedAt: now, organizationalEmail: "operator@fictional-demo.example",
        professionalCredential: { create: { passwordHash: await hashParticipantPassword(operatorPassword) } },
        accessAssignments: { create: { permissionGroup: "ADMINISTRATOR", scopeType: "PLATFORM", status: "ACTIVE", grantedAt: now,
          grantSource: "ACCOUNT", grantedById: admin, verificationReference: "Controlled, fictional independent operator fixture" } } } });
    }
    const { consumeAttempt } = createDatabaseParticipantStore(async () => db);
    // The password-only exception covers fictional facility staff and this one seeded administrator.
    // The independent recovery operator and every other professional keep MFA.
    const passwordOnlyAccount = passwordOnlyDemoAccounts({ administratorId: admin });
    const professionalAuth = createProfessionalAuth(createProfessionalDatabaseStore(async () => db, consumeAttempt),
      { key: randomBytes(32), isDemo: true, passwordOnlyAccount, clock });
    const professionalEnrollment = createProfessionalEnrollment({ db, deliver, choices: grants(), operatorId, consumeAttempt, passwordOnlyAccount, clock });
    const staffWorkspaces = createStaffWorkspaces({ db, passwordOnlyAccount, clock });
    const providerWorkspaces = createProviderWorkspaces({ db, passwordOnlyAccount, clock });
    return { db, professionalAuth, professionalEnrollment, staffWorkspaces, providerWorkspaces, close };
  } catch (error) { await close(); throw error; }
}
