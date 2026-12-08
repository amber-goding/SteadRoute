// Prior-revision upgrade rehearsal on PGlite (deployment plan section 8, item 8; see test/prior-revision.js). PGlite is
// PostgreSQL compiled to WebAssembly, not a PostgreSQL server; test/db/prior-revision-upgrade.test.js runs the same
// rehearsal on a disposable PostgreSQL database.
import { it } from "node:test";
import { createPgliteDatabase } from "../scripts/lib/professional-demo.js";
import { priorRevisionSkip, rehearsePriorRevision } from "./prior-revision.js";

it("upgrades records created by the pinned earlier revision's workflows and keeps them usable by the current services (PGlite)",
  { skip: priorRevisionSkip(), timeout: 300000 }, async (t) => {
    await rehearsePriorRevision(t, createPgliteDatabase);
  });
