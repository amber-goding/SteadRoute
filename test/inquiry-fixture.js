// A fictional database world for the participant inquiry-draft tests: PGlite (PostgreSQL compiled to WebAssembly, in
// process, one connection) with the real migrations and the fictional seed, passwords for Participants A and B, the
// walkthrough's facility settings, and application instances composed as src/services.js composes them.
//
// FIXTURE CLOCKS (labeled): `state.now` drives sessions and draft times; `state.catalogNow` drives listing freshness
// (the fixtures' last valid confirmation is Nov 19, 2026, so day 60 is Jan 18, 2027).
import { randomBytes } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { PrismaPGlite } from "pglite-prisma-adapter";
import { PrismaClient } from "../src/generated/prisma/client.ts";
import * as data from "../prisma/seed-data.js";
import { applyFixtures } from "../prisma/seed-apply.js";
import { createDatabaseParticipantStore } from "../src/auth/database-store.js";
import { createParticipantAuth } from "../src/auth/participant-auth.js";
import { participantCookies } from "../src/auth/participant-cookies.js";
import { hashParticipantPassword } from "../src/auth/secrets.js";
import { createDatabaseCatalog } from "../src/catalog/database-catalog.js";
import { createSavedPrograms } from "../src/participant/saved-programs.js";
import { createInquiryDrafts } from "../src/participant/inquiry-drafts.js";
import { createDatabaseInquiryStore } from "../src/participant/inquiry-store.js";
import { testConfig } from "./helpers.js";

const { ids } = data;
export const PARTICIPANT_A = Object.freeze({ id: ids.accounts.participantA, doc: "000417A", facility: ids.facilities.saguaro });
export const PARTICIPANT_B = Object.freeze({ id: ids.accounts.participantB, doc: "0090215", facility: ids.facilities.mesquite });
export const CATALOG_NOW = "2026-11-24T19:00:00.000Z";

export async function createInquiryWorld() {
  const engine = await PGlite.create();
  const db = new PrismaClient({ adapter: new PrismaPGlite(engine) });
  const root = new URL("../prisma/migrations/", import.meta.url);
  for (const name of (await readdir(root)).filter((n) => /^\d{14}_/.test(n)).sort()) {
    await engine.exec(await readFile(new URL(`${name}/migration.sql`, root), "utf8"));
  }
  await db.$transaction((tx) => applyFixtures(tx, data), { timeout: 30000 });
  const passwords = {};
  for (const who of [PARTICIPANT_A, PARTICIPANT_B]) {
    passwords[who.id] = `fictional passphrase ${randomBytes(12).toString("hex")}`;
    await db.participantCredential.create({ data: { accountId: who.id, passwordHash: await hashParticipantPassword(passwords[who.id]) } });
  }
  // The fictional walkthrough's facility settings (the hosted baseline and the professional demo set the same values).
  await db.facility.update({ where: { id: ids.facilities.saguaro }, data: { inquiriesEnabled: true } });
  await db.facility.update({ where: { id: ids.facilities.mesquite }, data: { inquiriesEnabled: true, applicationsEnabled: true } });

  const state = { now: Date.parse("2026-12-03T12:00:00Z"), catalogNow: new Date(CATALOG_NOW) };
  const clock = () => new Date(state.now);
  const config = testConfig();

  // The services one application instance needs, for startTestServer. `wrapStore` and `wrapAuth` let a test follow the
  // inquiry service's calls to its store and to participant auth (for example, to end the session just after one
  // returns); by default both are unchanged. Only the inquiry service sees the wrapped versions.
  function app(logger = undefined, { wrapStore = (store) => store, wrapAuth = (auth) => auth } = {}) {
    const getClient = async () => db;
    const store = createDatabaseParticipantStore(getClient);
    const auth = createParticipantAuth(store, { clock });
    const catalog = createDatabaseCatalog(getClient, { clock: () => new Date(+state.catalogNow) });
    const cookies = participantCookies(config);
    return {
      config, catalog, participantAuth: auth, logger,
      savedPrograms: createSavedPrograms({ store, auth, catalog, cookies }),
      inquiryDrafts: createInquiryDrafts({ store: wrapStore(createDatabaseInquiryStore(getClient)), auth: wrapAuth(auth), catalog, cookies, logger }),
    };
  }

  async function close() {
    await db.$disconnect();
    await engine.close();
  }

  return { engine, db, passwords, state, clock, config, app, close };
}
