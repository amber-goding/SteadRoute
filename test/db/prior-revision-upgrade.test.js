// Prior-revision upgrade rehearsal on real PostgreSQL (deployment plan section 8, item 8; see test/prior-revision.js).
// Runs in a new disposable schema of TEST_DATABASE_URL; without a usable test database it reports an explicit skip.
import { it } from "node:test";
import { createPostgresqlDatabase, testDatabaseTarget } from "../postgresql-harness.js";
import { priorRevisionSkip, rehearsePriorRevision } from "../prior-revision.js";

const { url, skip } = testDatabaseTarget();

it("upgrades records created by the pinned earlier revision's workflows and keeps them usable by the current services (PostgreSQL)",
  { skip: skip || priorRevisionSkip(), timeout: 300000 }, async (t) => {
    await rehearsePriorRevision(t, createPostgresqlDatabase(url, { label: "prior" }));
  });
