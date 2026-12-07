-- Participant saved programs (PRD section 23): a participant's shortlist of program-locations.
-- Additive. A reference only (participant, program-location, saved time), with a unique pair so a repeated or
-- concurrent save creates one row. No search criteria or profile data are stored here.

-- CreateTable
CREATE TABLE "participant_saved_programs" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "program_location_id" UUID NOT NULL,
    "saved_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "participant_saved_programs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "participant_saved_programs_account_id_program_location_id_key" ON "participant_saved_programs"("account_id", "program_location_id");
CREATE INDEX "participant_saved_programs_program_location_id_idx" ON "participant_saved_programs"("program_location_id");

-- AddForeignKey
ALTER TABLE "participant_saved_programs" ADD CONSTRAINT "participant_saved_programs_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "participant_saved_programs" ADD CONSTRAINT "participant_saved_programs_program_location_id_fkey" FOREIGN KEY ("program_location_id") REFERENCES "program_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Only a participant account has a shortlist. A professional account cannot hold saved programs through this table.
CREATE FUNCTION "participant_saved_programs_check_account"() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "accounts" WHERE "id" = NEW."account_id" AND "category" = 'PARTICIPANT') THEN
    RAISE EXCEPTION 'participant_saved_programs requires a participant account';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "participant_saved_programs_check_account"
  BEFORE INSERT OR UPDATE OF "account_id" ON "participant_saved_programs"
  FOR EACH ROW EXECUTE FUNCTION "participant_saved_programs_check_account"();
