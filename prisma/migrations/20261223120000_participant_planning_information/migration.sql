-- Participant planning information and an application's "Your information" (PRD sections 7, 11 and 17; wireframes 06,
-- 07 and 09). Additive: one enum, new nullable columns (and one counter with a default) on participant_profiles and
-- participant_application_drafts, CHECKs and two guard triggers. No existing row, column or constraint changes, and
-- nothing is backfilled.
--
-- The reusable profile gains the PRD section 11 common planning fields the participant edits themselves. Each draft
-- gains its own copy of that information, filled only by an explicit copy or by the participant's edits in the draft. A
-- later profile change never reaches a draft. The release date and its certainty stay staff-recorded: a draft can hold
-- them only exactly as the profile records them when they are copied.

-- CreateEnum
CREATE TYPE "PaymentAbility" AS ENUM ('ABLE_TO_PAY', 'PARTLY_ABLE', 'NEEDS_HELP', 'UNSURE');

-- AlterTable
ALTER TABLE "participant_profiles" ADD COLUMN     "communication_needs" VARCHAR(300),
ADD COLUMN     "destination" VARCHAR(100),
ADD COLUMN     "employment_plan" VARCHAR(300),
ADD COLUMN     "payment_ability" "PaymentAbility",
ADD COLUMN     "planning_revision" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "planning_updated_at" TIMESTAMPTZ(3),
ADD COLUMN     "transportation_plan" VARCHAR(300);

-- AlterTable
ALTER TABLE "participant_application_drafts" ADD COLUMN     "info_communication_needs" VARCHAR(300),
ADD COLUMN     "info_confirmed_revision" INTEGER,
ADD COLUMN     "info_destination" VARCHAR(100),
ADD COLUMN     "info_employment_plan" VARCHAR(300),
ADD COLUMN     "info_payment_ability" "PaymentAbility",
ADD COLUMN     "info_preferred_name" VARCHAR(100),
ADD COLUMN     "info_release_date" DATE,
ADD COLUMN     "info_release_date_certainty" "ReleaseDateCertainty",
ADD COLUMN     "info_transportation_plan" VARCHAR(300);

-- Planning text is plain, trimmed, non-blank and on one line (a blank value is NULL).
ALTER TABLE "participant_profiles" ADD CONSTRAINT "participant_profiles_planning_text_check" CHECK (
  ("preferred_name" IS NULL OR (btrim("preferred_name") = "preferred_name" AND "preferred_name" <> '' AND "preferred_name" !~ '[[:cntrl:]]'))
  AND ("destination" IS NULL OR (btrim("destination") = "destination" AND "destination" <> '' AND "destination" !~ '[[:cntrl:]]'))
  AND ("employment_plan" IS NULL OR (btrim("employment_plan") = "employment_plan" AND "employment_plan" <> '' AND "employment_plan" !~ '[[:cntrl:]]'))
  AND ("transportation_plan" IS NULL OR (btrim("transportation_plan") = "transportation_plan" AND "transportation_plan" <> '' AND "transportation_plan" !~ '[[:cntrl:]]'))
  AND ("communication_needs" IS NULL OR (btrim("communication_needs") = "communication_needs" AND "communication_needs" <> '' AND "communication_needs" !~ '[[:cntrl:]]'))
);
ALTER TABLE "participant_profiles" ADD CONSTRAINT "participant_profiles_planning_revision_check" CHECK ("planning_revision" >= 0);

ALTER TABLE "participant_application_drafts" ADD CONSTRAINT "participant_application_drafts_info_text_check" CHECK (
  ("info_preferred_name" IS NULL OR (btrim("info_preferred_name") = "info_preferred_name" AND "info_preferred_name" <> '' AND "info_preferred_name" !~ '[[:cntrl:]]'))
  AND ("info_destination" IS NULL OR (btrim("info_destination") = "info_destination" AND "info_destination" <> '' AND "info_destination" !~ '[[:cntrl:]]'))
  AND ("info_employment_plan" IS NULL OR (btrim("info_employment_plan") = "info_employment_plan" AND "info_employment_plan" <> '' AND "info_employment_plan" !~ '[[:cntrl:]]'))
  AND ("info_transportation_plan" IS NULL OR (btrim("info_transportation_plan") = "info_transportation_plan" AND "info_transportation_plan" <> '' AND "info_transportation_plan" !~ '[[:cntrl:]]'))
  AND ("info_communication_needs" IS NULL OR (btrim("info_communication_needs") = "info_communication_needs" AND "info_communication_needs" <> '' AND "info_communication_needs" !~ '[[:cntrl:]]'))
);
-- A release date is left out (both NULL), copied as not yet known (UNKNOWN, no date), or copied with its date and
-- whether it is CONFIRMED or ESTIMATED. Certainty is never dropped from a copied date.
ALTER TABLE "participant_application_drafts" ADD CONSTRAINT "participant_application_drafts_info_release_check" CHECK (
  ("info_release_date_certainty" IS NULL AND "info_release_date" IS NULL)
  OR ("info_release_date_certainty" = 'UNKNOWN' AND "info_release_date" IS NULL)
  OR ("info_release_date_certainty" IN ('CONFIRMED', 'ESTIMATED') AND "info_release_date" IS NOT NULL)
);
ALTER TABLE "participant_application_drafts" ADD CONSTRAINT "participant_application_drafts_info_confirmed_check" CHECK (
  "info_confirmed_revision" IS NULL OR ("info_confirmed_revision" >= 1 AND "info_confirmed_revision" <= "revision")
);

-- ---- Guards --------------------------------------------------------------------------------------------------

-- Every change to the planning information (the participant's own fields, or the staff-recorded release date and
-- certainty) advances planning_revision by exactly one, whatever path writes it; nothing else changes the counter. A
-- page carries the revision it showed, so it can't save over, or copy from, a version it didn't show.
CREATE FUNCTION "participant_profiles_planning_revision"() RETURNS trigger AS $$
BEGIN
  IF (NEW."preferred_name", NEW."destination", NEW."employment_plan", NEW."transportation_plan", NEW."payment_ability",
      NEW."communication_needs", NEW."release_date", NEW."release_date_certainty")
     IS DISTINCT FROM (OLD."preferred_name", OLD."destination", OLD."employment_plan", OLD."transportation_plan", OLD."payment_ability",
      OLD."communication_needs", OLD."release_date", OLD."release_date_certainty") THEN
    NEW."planning_revision" := OLD."planning_revision" + 1;
  ELSE
    NEW."planning_revision" := OLD."planning_revision";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "participant_profiles_planning_revision"
  BEFORE UPDATE ON "participant_profiles"
  FOR EACH ROW EXECUTE FUNCTION "participant_profiles_planning_revision"();

-- An application's own information starts empty and unconfirmed. A release date and certainty can only be put in a draft
-- exactly as the participant's profile records them at that moment (so a draft never holds a date staff didn't record,
-- or an estimate shown as confirmed). Any change to the information clears the participant's confirmation, unless the
-- same change confirms it; a confirmation always names the revision it was made at.
CREATE FUNCTION "participant_application_drafts_information_guard"() RETURNS trigger AS $$
DECLARE
  profile RECORD;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF (NEW."info_preferred_name", NEW."info_destination", NEW."info_employment_plan", NEW."info_transportation_plan",
        NEW."info_payment_ability", NEW."info_communication_needs", NEW."info_release_date", NEW."info_release_date_certainty",
        NEW."info_confirmed_revision") IS DISTINCT FROM (NULL::varchar, NULL::varchar, NULL::varchar, NULL::varchar,
        NULL::"PaymentAbility", NULL::varchar, NULL::date, NULL::"ReleaseDateCertainty", NULL::integer) THEN
      RAISE EXCEPTION 'an application draft''s information starts empty and unconfirmed';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."info_release_date_certainty" IS NOT NULL
     AND (NEW."info_release_date", NEW."info_release_date_certainty") IS DISTINCT FROM (OLD."info_release_date", OLD."info_release_date_certainty") THEN
    SELECT "release_date", "release_date_certainty" INTO profile FROM "participant_profiles" WHERE "account_id" = NEW."account_id";
    IF NOT FOUND OR (NEW."info_release_date", NEW."info_release_date_certainty") IS DISTINCT FROM (profile."release_date", profile."release_date_certainty") THEN
      RAISE EXCEPTION 'an application''s release date is copied unchanged from the participant''s profile';
    END IF;
  END IF;
  IF (NEW."info_preferred_name", NEW."info_destination", NEW."info_employment_plan", NEW."info_transportation_plan",
      NEW."info_payment_ability", NEW."info_communication_needs", NEW."info_release_date", NEW."info_release_date_certainty")
     IS DISTINCT FROM (OLD."info_preferred_name", OLD."info_destination", OLD."info_employment_plan", OLD."info_transportation_plan",
      OLD."info_payment_ability", OLD."info_communication_needs", OLD."info_release_date", OLD."info_release_date_certainty")
     AND NEW."info_confirmed_revision" IS NOT NULL AND NEW."info_confirmed_revision" <> NEW."revision" THEN
    RAISE EXCEPTION 'changed application information needs a fresh confirmation';
  END IF;
  IF NEW."info_confirmed_revision" IS NOT NULL AND NEW."info_confirmed_revision" IS DISTINCT FROM OLD."info_confirmed_revision"
     AND NEW."info_confirmed_revision" <> NEW."revision" THEN
    RAISE EXCEPTION 'a confirmation of application information names the revision it was made at';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "participant_application_drafts_information_guard"
  BEFORE INSERT OR UPDATE ON "participant_application_drafts"
  FOR EACH ROW EXECUTE FUNCTION "participant_application_drafts_information_guard"();
