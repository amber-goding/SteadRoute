-- CreateEnum
CREATE TYPE "AssignmentChangeAction" AS ENUM ('SUSPENDED', 'RESTORED');

-- CreateTable
CREATE TABLE "access_assignment_changes" (
    "id" UUID NOT NULL,
    "assignment_id" UUID NOT NULL,
    "action" "AssignmentChangeAction" NOT NULL,
    "actor_id" UUID NOT NULL,
    "actor_permission_group" "PermissionGroup" NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "authority_confirmed" BOOLEAN NOT NULL DEFAULT false,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "access_assignment_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "access_assignment_changes_assignment_id_occurred_at_idx" ON "access_assignment_changes"("assignment_id", "occurred_at");

-- AddForeignKey
ALTER TABLE "access_assignment_changes" ADD CONSTRAINT "access_assignment_changes_assignment_id_fkey" FOREIGN KEY ("assignment_id") REFERENCES "access_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_assignment_changes" ADD CONSTRAINT "access_assignment_changes_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A change always has a real reason. A restoration also records that the actor
-- explicitly confirmed current authority. Only these two roles act on assignments.
ALTER TABLE "access_assignment_changes"
  ADD CONSTRAINT "access_assignment_changes_reason_check" CHECK (btrim("reason") <> ''),
  ADD CONSTRAINT "access_assignment_changes_restore_confirmation_check" CHECK ("action" <> 'RESTORED' OR "authority_confirmed"),
  ADD CONSTRAINT "access_assignment_changes_actor_role_check" CHECK ("actor_permission_group" IN ('SUPERVISOR', 'ADMINISTRATOR'));

-- History is append-only: a recorded change cannot be edited or removed.
CREATE FUNCTION "access_assignment_changes_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'access_assignment_changes is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "access_assignment_changes_append_only"
  BEFORE UPDATE OR DELETE ON "access_assignment_changes"
  FOR EACH ROW EXECUTE FUNCTION "access_assignment_changes_append_only"();
