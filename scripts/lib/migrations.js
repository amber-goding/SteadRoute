// The checked-in Prisma migrations, in the order `prisma migrate deploy` applies them. Used by the isolated demo
// database and the test harnesses, which apply the same SQL files rather than a separate copy of the schema.
import { readdir, readFile } from "node:fs/promises";

const root = new URL("../../prisma/migrations/", import.meta.url);

export async function migrationNames() {
  return (await readdir(root)).filter((name) => /^\d{14}_/.test(name)).sort();
}

export function migrationSql(name) {
  return readFile(new URL(name + "/migration.sql", root), "utf8");
}

// Applies the named migrations, in the given order, through `exec` (a function that runs one multi-statement script).
export async function applyMigrations(exec, names) {
  for (const name of names ?? await migrationNames()) await exec(await migrationSql(name));
}
