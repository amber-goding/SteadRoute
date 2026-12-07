-- Provider workspaces (PRD sections 3, 8 and AC10): a provider manager suspends a colleague in scope
-- immediately, and only a designated reviewer restores provider access. Additive: the same append-only
-- history table now also records those two actors.

ALTER TABLE "access_assignment_changes" DROP CONSTRAINT "access_assignment_changes_actor_role_check";
ALTER TABLE "access_assignment_changes"
  ADD CONSTRAINT "access_assignment_changes_actor_role_check"
  CHECK ("actor_permission_group" IN ('SUPERVISOR', 'ADMINISTRATOR', 'PROVIDER_MANAGER', 'DESIGNATED_REVIEWER'));

-- Defense in depth for the service rules. Nobody records a change to their own assignment. A change to a
-- provider assignment (manager, listing editor or intake staff) is a suspension recorded under provider
-- manager authority or a restoration recorded under designated reviewer authority, and provider-side
-- authority never changes facility staff. Facility staff rules are unchanged.
CREATE FUNCTION "access_assignment_changes_authority"() RETURNS trigger AS $$
DECLARE
  target RECORD;
BEGIN
  SELECT "account_id", "permission_group" INTO target FROM "access_assignments" WHERE "id" = NEW."assignment_id";
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF target."account_id" = NEW."actor_id" THEN
    RAISE EXCEPTION 'access_assignment_changes: nobody changes their own assignment';
  END IF;
  IF target."permission_group" IN ('PROVIDER_MANAGER', 'LISTING_EDITOR', 'INTAKE_STAFF') THEN
    IF NOT ((NEW."action" = 'SUSPENDED' AND NEW."actor_permission_group" = 'PROVIDER_MANAGER')
         OR (NEW."action" = 'RESTORED' AND NEW."actor_permission_group" = 'DESIGNATED_REVIEWER')) THEN
      RAISE EXCEPTION 'access_assignment_changes: provider access is suspended by a provider manager and restored by a designated reviewer';
    END IF;
  ELSIF NEW."actor_permission_group" IN ('PROVIDER_MANAGER', 'DESIGNATED_REVIEWER') THEN
    RAISE EXCEPTION 'access_assignment_changes: provider authority does not change this assignment';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "access_assignment_changes_authority"
  BEFORE INSERT ON "access_assignment_changes"
  FOR EACH ROW EXECUTE FUNCTION "access_assignment_changes_authority"();
