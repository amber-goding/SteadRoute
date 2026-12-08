// Isolated development runtime. By default the database is a new in-memory PGlite engine with no network listener.
// Tests may inject another disposable database (see test/postgresql-harness.js); the demo script never does.
import { randomBytes, randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { PrismaPGlite } from "pglite-prisma-adapter";
import { PrismaClient } from "../../src/generated/prisma/client.ts";
import * as fixtures from "../../prisma/seed-data.js";
import { applyFixtures } from "../../prisma/seed-apply.js";
import { applyMigrations } from "./migrations.js";
import { createProfessionalDatabaseStore } from "../../src/auth/professional-database.js";
import { createDatabaseParticipantStore } from "../../src/auth/database-store.js";
import { createProfessionalAuth } from "../../src/auth/professional-auth.js";
import { createProfessionalEnrollment, passwordOnlyDemoAccounts } from "../../src/auth/professional-enrollment.js";
import { createStaffWorkspaces } from "../../src/staff/workspaces.js";
import { createProviderWorkspaces } from "../../src/provider/workspaces.js";
import { hashParticipantPassword, validProfessionalPassword } from "../../src/auth/secrets.js";
import { isCommonPassword } from "../../src/auth/password-policy.js";

// A database factory returns { engine, db, exec, connect, close }: a Prisma client on an empty database, a function
// that runs one multi-statement SQL script on it, a function that opens another independent Prisma client on the
// same data (or refuses when the engine has a single connection), and a function that releases everything. Test
// factories also offer `query` (rows of one statement) and `client(PrismaClientClass)`, a client of another generated
// schema (for example an earlier revision's) on the same data.
export async function createPgliteDatabase() {
  const engine = await PGlite.create();
  const clients = [];
  const client = (Client = PrismaClient) => {
    const created = new Client({ adapter: new PrismaPGlite(engine) });
    clients.push(created);
    return created;
  };
  return {
    engine: "pglite",
    db: client(),
    exec: (sql) => engine.exec(sql),
    query: async (text, values = []) => (await engine.query(text, values)).rows,
    client,
    connect: async () => { throw new Error("PGlite has a single connection; independent connections need PostgreSQL."); },
    close: async () => {
      for (const created of clients) await created.$disconnect();
      await engine.close();
    },
  };
}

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
export async function createEnrollmentDemo({ adminPassword, operatorPassword, deliver, clock = () => new Date(), database = createPgliteDatabase }) {
  for (const phrase of [adminPassword, ...(operatorPassword ? [operatorPassword] : [])]) {
    if (!validProfessionalPassword(phrase) || isCommonPassword(phrase)) throw new Error("Choose a demo passphrase of 12 to 64 characters for each configured operator.");
  }
  if (operatorPassword === adminPassword) throw new Error("The independent operator needs a separate passphrase.");
  const store = await database();
  const { db } = store;
  // The factory owns every client and connection it opened, including those from connect().
  const close = () => store.close();
  try {
    await applyMigrations(store.exec);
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
    // The password-only exception covers fictional facility staff and this one seeded administrator.
    // The independent recovery operator and every other professional keep MFA.
    const passwordOnlyAccount = passwordOnlyDemoAccounts({ administratorId: admin });
    const key = randomBytes(32);
    const choices = grants();
    // Every service set shares the same key, operator and rules, so a second set on an independent connection
    // reads the same challenges, sessions and invitations as the first.
    function services(client) {
      const { consumeAttempt } = createDatabaseParticipantStore(async () => client);
      return {
        db: client,
        professionalAuth: createProfessionalAuth(createProfessionalDatabaseStore(async () => client, consumeAttempt),
          { key, isDemo: true, passwordOnlyAccount, clock }),
        professionalEnrollment: createProfessionalEnrollment({ db: client, deliver, choices, operatorId, consumeAttempt, passwordOnlyAccount, clock }),
        staffWorkspaces: createStaffWorkspaces({ db: client, passwordOnlyAccount, clock }),
        providerWorkspaces: createProviderWorkspaces({ db: client, passwordOnlyAccount, clock }),
      };
    }
    // Another service set on a new, independent database connection (PostgreSQL only). Tests may pass `wrap` to
    // observe or time that client's transactions; the services themselves are unchanged.
    const connect = async (wrap = (client) => client) => services(wrap(await store.connect()));
    return { ...services(db), engine: store.engine, connect, close };
  } catch (error) { await close(); throw error; }
}
