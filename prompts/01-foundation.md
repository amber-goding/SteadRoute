# Milestone 1 — application foundation

Read the current status and milestone 1 in `docs/BUILD_PLAN.md`. Follow the shared project instructions. Consult PRD §§16–17 and 22–23 for schema and architecture decisions.

- Build the Express/EJS foundation with validated configuration, static assets, a provisional accessible homepage, a health response limited to checks performed, and safe 404/500 handling. Verify official compatibility, pin dependencies and document setup, development, start and check commands. Use placeholder-only environment examples.
- Add the initial Prisma/PostgreSQL people, scoped-access and catalog relationships, a versioned migration and repeatable fictional development seed. Keep protected areas closed and private files outside public assets.
- Start the app through its documented entry point. Test homepage, assets, health, 404, controlled server failure and invalid configuration. Check keyboard use and narrow layout. Validate the schema and generate the client. Against an authorized development database, apply the migration, seed twice and query the records. Otherwise report exactly which checks remain.
- Update BUILD_STATUS.md with branch, changed paths, commands, results and gaps. Stop before the research journey and leave changes unstaged for review.
