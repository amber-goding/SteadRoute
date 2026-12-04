-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "AccountCategory" AS ENUM ('PARTICIPANT', 'PROFESSIONAL');

-- CreateEnum
CREATE TYPE "AccountStatus" AS ENUM ('PENDING', 'ACTIVE', 'SUSPENDED', 'CLOSED');

-- CreateEnum
CREATE TYPE "RecordStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "OrganizationStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'CLOSED');

-- CreateEnum
CREATE TYPE "OrganizationType" AS ENUM ('NONPROFIT', 'FOR_PROFIT', 'GOVERNMENT', 'FAITH_BASED', 'OTHER', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "PermissionGroup" AS ENUM ('COIII', 'SUPERVISOR', 'PROVIDER_MANAGER', 'LISTING_EDITOR', 'INTAKE_STAFF', 'DESIGNATED_REVIEWER', 'SENSITIVE_QUESTION_REVIEWER', 'ADMINISTRATOR');

-- CreateEnum
CREATE TYPE "ScopeType" AS ENUM ('FACILITY', 'ORGANIZATION', 'PROGRAM', 'PLATFORM');

-- CreateEnum
CREATE TYPE "AssignmentStatus" AS ENUM ('PENDING', 'ACTIVE', 'SUSPENDED', 'REVOKED');

-- CreateEnum
CREATE TYPE "GrantSource" AS ENUM ('ACCOUNT', 'SETUP_COMMAND');

-- CreateEnum
CREATE TYPE "ReleaseDateCertainty" AS ENUM ('CONFIRMED', 'ESTIMATED', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "ProgramCategory" AS ENUM ('TRANSITIONAL_HOUSING', 'SOBER_LIVING');

-- CreateEnum
CREATE TYPE "CoordinatePrecision" AS ENUM ('PUBLIC_ADDRESS', 'GENERALIZED');

-- CreateEnum
CREATE TYPE "ParticipationStatus" AS ENUM ('RESEARCH_ONLY', 'PARTICIPATING', 'PAUSED');

-- CreateEnum
CREATE TYPE "ListingType" AS ENUM ('PROVIDER_MANAGED', 'RESEARCH');

-- CreateEnum
CREATE TYPE "ListingStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'PUBLISHED', 'SUPERSEDED', 'UNPUBLISHED', 'REJECTED');

-- CreateEnum
CREATE TYPE "FactState" AS ENUM ('UNKNOWN', 'CONFIRMED', 'CONDITIONAL');

-- CreateEnum
CREATE TYPE "BillingPeriod" AS ENUM ('DAILY', 'WEEKLY', 'EVERY_TWO_WEEKS', 'EVERY_FOUR_WEEKS', 'CALENDAR_MONTH');

-- CreateEnum
CREATE TYPE "CostBasis" AS ENUM ('PER_PERSON', 'PER_HOUSEHOLD');

-- CreateEnum
CREATE TYPE "IntakeStatus" AS ENUM ('ACCEPTING_APPLICATIONS', 'WAITLIST_ONLY', 'NOT_ACCEPTING', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "EvidenceSourceType" AS ENUM ('PROVIDER_CONFIRMATION', 'PUBLIC_WEBPAGE', 'PUBLIC_DOCUMENT', 'REVIEWER_CONTACT');

-- CreateTable
CREATE TABLE "agencies" (
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "status" "RecordStatus" NOT NULL DEFAULT 'ACTIVE',
    "is_fictional" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "agencies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "facilities" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "city" VARCHAR(100) NOT NULL,
    "state" CHAR(2) NOT NULL,
    "status" "RecordStatus" NOT NULL DEFAULT 'ACTIVE',
    "inquiries_enabled" BOOLEAN NOT NULL DEFAULT false,
    "applications_enabled" BOOLEAN NOT NULL DEFAULT false,
    "is_fictional" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "facilities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounts" (
    "id" UUID NOT NULL,
    "display_name" VARCHAR(200) NOT NULL,
    "category" "AccountCategory" NOT NULL,
    "status" "AccountStatus" NOT NULL DEFAULT 'PENDING',
    "issuing_agency_id" UUID,
    "doc_number" VARCHAR(32),
    "organizational_email" VARCHAR(254),
    "email_verified_at" TIMESTAMPTZ(3),
    "activated_at" TIMESTAMPTZ(3),
    "closed_at" TIMESTAMPTZ(3),
    "is_fictional" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "access_assignments" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "account_category" "AccountCategory" NOT NULL DEFAULT 'PROFESSIONAL',
    "permission_group" "PermissionGroup" NOT NULL,
    "scope_type" "ScopeType" NOT NULL,
    "facility_id" UUID,
    "organization_id" UUID,
    "program_id" UUID,
    "status" "AssignmentStatus" NOT NULL DEFAULT 'PENDING',
    "effective_from" TIMESTAMPTZ(3),
    "effective_until" TIMESTAMPTZ(3),
    "granted_by_id" UUID,
    "granted_at" TIMESTAMPTZ(3),
    "grant_source" "GrantSource",
    "suspended_by_id" UUID,
    "suspended_at" TIMESTAMPTZ(3),
    "suspension_reason" VARCHAR(500),
    "revoked_by_id" UUID,
    "revoked_at" TIMESTAMPTZ(3),
    "revocation_reason" VARCHAR(500),
    "verification_reference" VARCHAR(200),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "access_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "participant_profiles" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "account_category" "AccountCategory" NOT NULL DEFAULT 'PARTICIPANT',
    "current_facility_id" UUID NOT NULL,
    "primary_coiii_id" UUID,
    "preferred_name" VARCHAR(100),
    "release_date" DATE,
    "release_date_certainty" "ReleaseDateCertainty" NOT NULL DEFAULT 'UNKNOWN',
    "last_updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "participant_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "participant_capabilities" (
    "id" UUID NOT NULL,
    "participant_profile_id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "inquiries_enabled" BOOLEAN NOT NULL DEFAULT false,
    "applications_enabled" BOOLEAN NOT NULL DEFAULT false,
    "last_changed_by_id" UUID,
    "last_changed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "participant_capabilities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "participant_capability_changes" (
    "id" UUID NOT NULL,
    "capability_id" UUID NOT NULL,
    "inquiries_enabled" BOOLEAN NOT NULL,
    "applications_enabled" BOOLEAN NOT NULL,
    "changed_by_id" UUID NOT NULL,
    "changed_at" TIMESTAMPTZ(3) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "participant_capability_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organizations" (
    "id" UUID NOT NULL,
    "legal_name" VARCHAR(200) NOT NULL,
    "public_name" VARCHAR(200),
    "organization_type" "OrganizationType" NOT NULL DEFAULT 'UNKNOWN',
    "website" VARCHAR(500),
    "ein" VARCHAR(10),
    "status" "OrganizationStatus" NOT NULL DEFAULT 'ACTIVE',
    "is_fictional" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "programs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "category" "ProgramCategory" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "programs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "locations" (
    "id" UUID NOT NULL,
    "city" VARCHAR(100) NOT NULL,
    "state" CHAR(2) NOT NULL,
    "postal_code" VARCHAR(10),
    "public_address" VARCHAR(300),
    "public_latitude" DECIMAL(9,6),
    "public_longitude" DECIMAL(9,6),
    "coordinate_precision" "CoordinatePrecision",
    "is_fictional" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "locations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "location_confidential_details" (
    "id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "address_line" VARCHAR(300),
    "latitude" DECIMAL(9,6),
    "longitude" DECIMAL(9,6),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "location_confidential_details_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "program_locations" (
    "id" UUID NOT NULL,
    "program_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "participation_status" "ParticipationStatus" NOT NULL DEFAULT 'RESEARCH_ONLY',
    "inquiries_enabled" BOOLEAN NOT NULL DEFAULT false,
    "applications_enabled" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "program_locations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listing_versions" (
    "id" UUID NOT NULL,
    "program_location_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "listing_type" "ListingType" NOT NULL,
    "status" "ListingStatus" NOT NULL DEFAULT 'DRAFT',
    "summary" VARCHAR(2000),
    "intake_status" "IntakeStatus" NOT NULL DEFAULT 'UNKNOWN',
    "recurring_cost_state" "FactState" NOT NULL DEFAULT 'UNKNOWN',
    "recurring_cost_min_cents" INTEGER,
    "recurring_cost_max_cents" INTEGER,
    "recurring_billing_period" "BillingPeriod",
    "recurring_cost_basis" "CostBasis",
    "recurring_cost_note" VARCHAR(500),
    "upfront_cost_state" "FactState" NOT NULL DEFAULT 'UNKNOWN',
    "upfront_cost_cents" INTEGER,
    "upfront_cost_note" VARCHAR(500),
    "public_phone" VARCHAR(40),
    "public_website" VARCHAR(500),
    "created_by_id" UUID,
    "reviewed_by_id" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "published_by_id" UUID,
    "published_at" TIMESTAMPTZ(3),
    "last_valid_confirmation_at" TIMESTAMPTZ(3),
    "unpublished_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "listing_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "source_evidence" (
    "id" UUID NOT NULL,
    "listing_version_id" UUID NOT NULL,
    "field_key" VARCHAR(100) NOT NULL,
    "source_type" "EvidenceSourceType" NOT NULL,
    "source_url" VARCHAR(2000),
    "source_title" VARCHAR(300),
    "excerpt" TEXT,
    "excerpt_displayable" BOOLEAN NOT NULL DEFAULT false,
    "original_value" JSONB,
    "reviewed_value" JSONB,
    "retrieved_at" TIMESTAMPTZ(3),
    "confirmed_at" TIMESTAMPTZ(3),
    "recorded_by_id" UUID,
    "reviewed_by_id" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "source_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agencies_code_key" ON "agencies"("code");

-- CreateIndex
CREATE UNIQUE INDEX "facilities_agency_id_code_key" ON "facilities"("agency_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_organizational_email_key" ON "accounts"("organizational_email");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_issuing_agency_id_doc_number_key" ON "accounts"("issuing_agency_id", "doc_number");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_id_category_key" ON "accounts"("id", "category");

-- CreateIndex
CREATE INDEX "access_assignments_account_id_status_idx" ON "access_assignments"("account_id", "status");

-- CreateIndex
CREATE INDEX "access_assignments_facility_id_permission_group_idx" ON "access_assignments"("facility_id", "permission_group");

-- CreateIndex
CREATE INDEX "access_assignments_organization_id_permission_group_idx" ON "access_assignments"("organization_id", "permission_group");

-- CreateIndex
CREATE INDEX "access_assignments_program_id_permission_group_idx" ON "access_assignments"("program_id", "permission_group");

-- CreateIndex
CREATE UNIQUE INDEX "access_assignments_one_setup_command_grant" ON "access_assignments"("grant_source") WHERE (grant_source = 'SETUP_COMMAND');

-- CreateIndex
CREATE UNIQUE INDEX "participant_profiles_account_id_key" ON "participant_profiles"("account_id");

-- CreateIndex
CREATE INDEX "participant_profiles_current_facility_id_idx" ON "participant_profiles"("current_facility_id");

-- CreateIndex
CREATE UNIQUE INDEX "participant_profiles_account_id_account_category_key" ON "participant_profiles"("account_id", "account_category");

-- CreateIndex
CREATE INDEX "participant_capabilities_facility_id_idx" ON "participant_capabilities"("facility_id");

-- CreateIndex
CREATE UNIQUE INDEX "participant_capabilities_participant_profile_id_facility_id_key" ON "participant_capabilities"("participant_profile_id", "facility_id");

-- CreateIndex
CREATE INDEX "participant_capability_changes_capability_id_changed_at_idx" ON "participant_capability_changes"("capability_id", "changed_at");

-- CreateIndex
CREATE UNIQUE INDEX "programs_organization_id_name_key" ON "programs"("organization_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "location_confidential_details_location_id_key" ON "location_confidential_details"("location_id");

-- CreateIndex
CREATE INDEX "program_locations_location_id_idx" ON "program_locations"("location_id");

-- CreateIndex
CREATE UNIQUE INDEX "program_locations_program_id_location_id_key" ON "program_locations"("program_id", "location_id");

-- CreateIndex
CREATE INDEX "listing_versions_status_idx" ON "listing_versions"("status");

-- CreateIndex
CREATE UNIQUE INDEX "listing_versions_program_location_id_version_number_key" ON "listing_versions"("program_location_id", "version_number");

-- CreateIndex
CREATE UNIQUE INDEX "listing_versions_one_published_per_program_location" ON "listing_versions"("program_location_id") WHERE (status = 'PUBLISHED');

-- CreateIndex
CREATE INDEX "source_evidence_listing_version_id_field_key_idx" ON "source_evidence"("listing_version_id", "field_key");

-- AddForeignKey
ALTER TABLE "facilities" ADD CONSTRAINT "facilities_agency_id_fkey" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_issuing_agency_id_fkey" FOREIGN KEY ("issuing_agency_id") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_assignments" ADD CONSTRAINT "access_assignments_account_id_account_category_fkey" FOREIGN KEY ("account_id", "account_category") REFERENCES "accounts"("id", "category") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "access_assignments" ADD CONSTRAINT "access_assignments_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_assignments" ADD CONSTRAINT "access_assignments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_assignments" ADD CONSTRAINT "access_assignments_program_id_fkey" FOREIGN KEY ("program_id") REFERENCES "programs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_assignments" ADD CONSTRAINT "access_assignments_granted_by_id_fkey" FOREIGN KEY ("granted_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_assignments" ADD CONSTRAINT "access_assignments_suspended_by_id_fkey" FOREIGN KEY ("suspended_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_assignments" ADD CONSTRAINT "access_assignments_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_profiles" ADD CONSTRAINT "participant_profiles_account_id_account_category_fkey" FOREIGN KEY ("account_id", "account_category") REFERENCES "accounts"("id", "category") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "participant_profiles" ADD CONSTRAINT "participant_profiles_current_facility_id_fkey" FOREIGN KEY ("current_facility_id") REFERENCES "facilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_profiles" ADD CONSTRAINT "participant_profiles_primary_coiii_id_fkey" FOREIGN KEY ("primary_coiii_id") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_profiles" ADD CONSTRAINT "participant_profiles_last_updated_by_id_fkey" FOREIGN KEY ("last_updated_by_id") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_capabilities" ADD CONSTRAINT "participant_capabilities_participant_profile_id_fkey" FOREIGN KEY ("participant_profile_id") REFERENCES "participant_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_capabilities" ADD CONSTRAINT "participant_capabilities_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_capabilities" ADD CONSTRAINT "participant_capabilities_last_changed_by_id_fkey" FOREIGN KEY ("last_changed_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_capability_changes" ADD CONSTRAINT "participant_capability_changes_capability_id_fkey" FOREIGN KEY ("capability_id") REFERENCES "participant_capabilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_capability_changes" ADD CONSTRAINT "participant_capability_changes_changed_by_id_fkey" FOREIGN KEY ("changed_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "programs" ADD CONSTRAINT "programs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "location_confidential_details" ADD CONSTRAINT "location_confidential_details_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "program_locations" ADD CONSTRAINT "program_locations_program_id_fkey" FOREIGN KEY ("program_id") REFERENCES "programs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "program_locations" ADD CONSTRAINT "program_locations_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listing_versions" ADD CONSTRAINT "listing_versions_program_location_id_fkey" FOREIGN KEY ("program_location_id") REFERENCES "program_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listing_versions" ADD CONSTRAINT "listing_versions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listing_versions" ADD CONSTRAINT "listing_versions_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listing_versions" ADD CONSTRAINT "listing_versions_published_by_id_fkey" FOREIGN KEY ("published_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "source_evidence" ADD CONSTRAINT "source_evidence_listing_version_id_fkey" FOREIGN KEY ("listing_version_id") REFERENCES "listing_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "source_evidence" ADD CONSTRAINT "source_evidence_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "source_evidence" ADD CONSTRAINT "source_evidence_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written integrity rules that schema.prisma cannot express.
-- Prisma ignores CHECK constraints when diffing, so these do not cause drift.
-- A CHECK passes when its expression is NULL, so every nullable comparison
-- below is guarded with IS NULL / IS NOT NULL.
-- ---------------------------------------------------------------------------

-- State codes
ALTER TABLE "facilities" ADD CONSTRAINT "facilities_state_check" CHECK ("state" ~ '^[A-Z]{2}$');
ALTER TABLE "locations" ADD CONSTRAINT "locations_state_check" CHECK ("state" ~ '^[A-Z]{2}$');

-- Accounts: participants sign in with issuing agency + DOC number and have no
-- organizational email; professionals have no DOC identity.
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_identity_by_category_check" CHECK (
  ("category" = 'PARTICIPANT' AND "issuing_agency_id" IS NOT NULL AND "doc_number" IS NOT NULL AND "organizational_email" IS NULL)
  OR ("category" = 'PROFESSIONAL' AND "issuing_agency_id" IS NULL AND "doc_number" IS NULL)
);
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_doc_number_text_check" CHECK ("doc_number" IS NULL OR ("doc_number" <> '' AND "doc_number" !~ '\s'));
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_email_lowercase_check" CHECK ("organizational_email" IS NULL OR "organizational_email" = lower("organizational_email"));
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_email_verified_check" CHECK ("email_verified_at" IS NULL OR "organizational_email" IS NOT NULL);
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_closed_at_check" CHECK ("status" <> 'CLOSED' OR "closed_at" IS NOT NULL);
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_display_name_check" CHECK (btrim("display_name") <> '');

-- Access assignments: professional accounts only, one real scope reference
-- matching scope_type, and valid permission group / scope combinations.
ALTER TABLE "access_assignments" ADD CONSTRAINT "access_assignments_professional_account_check" CHECK ("account_category" = 'PROFESSIONAL');
ALTER TABLE "access_assignments" ADD CONSTRAINT "access_assignments_scope_reference_check" CHECK (
  ("scope_type" = 'FACILITY' AND "facility_id" IS NOT NULL AND "organization_id" IS NULL AND "program_id" IS NULL)
  OR ("scope_type" = 'ORGANIZATION' AND "organization_id" IS NOT NULL AND "facility_id" IS NULL AND "program_id" IS NULL)
  OR ("scope_type" = 'PROGRAM' AND "program_id" IS NOT NULL AND "facility_id" IS NULL AND "organization_id" IS NULL)
  OR ("scope_type" = 'PLATFORM' AND "facility_id" IS NULL AND "organization_id" IS NULL AND "program_id" IS NULL)
);
ALTER TABLE "access_assignments" ADD CONSTRAINT "access_assignments_group_scope_check" CHECK (
  ("permission_group" IN ('COIII', 'SUPERVISOR') AND "scope_type" = 'FACILITY')
  OR ("permission_group" IN ('PROVIDER_MANAGER', 'LISTING_EDITOR', 'INTAKE_STAFF') AND "scope_type" IN ('ORGANIZATION', 'PROGRAM'))
  OR ("permission_group" IN ('DESIGNATED_REVIEWER', 'SENSITIVE_QUESTION_REVIEWER', 'ADMINISTRATOR') AND "scope_type" = 'PLATFORM')
);
-- Attribution (PRD section 17): every grant names its granting account, except
-- the first administrator created by the controlled setup command.
-- grant_source is nullable, so each branch tests IS NOT NULL before comparing;
-- otherwise a NULL source would make the whole CHECK NULL, which passes.
ALTER TABLE "access_assignments" ADD CONSTRAINT "access_assignments_grant_attribution_check" CHECK (
  ("granted_at" IS NULL AND "granted_by_id" IS NULL AND "grant_source" IS NULL)
  OR ("granted_at" IS NOT NULL AND "grant_source" IS NOT NULL AND "grant_source" = 'ACCOUNT' AND "granted_by_id" IS NOT NULL)
  OR ("granted_at" IS NOT NULL AND "grant_source" IS NOT NULL AND "grant_source" = 'SETUP_COMMAND' AND "granted_by_id" IS NULL AND "permission_group" = 'ADMINISTRATOR')
);
ALTER TABLE "access_assignments" ADD CONSTRAINT "access_assignments_no_self_grant_check" CHECK ("granted_by_id" IS NULL OR "granted_by_id" <> "account_id");
ALTER TABLE "access_assignments" ADD CONSTRAINT "access_assignments_suspension_record_check" CHECK (
  ("suspended_at" IS NULL AND "suspended_by_id" IS NULL AND "suspension_reason" IS NULL)
  OR ("suspended_at" IS NOT NULL AND "suspended_by_id" IS NOT NULL AND "suspension_reason" IS NOT NULL AND btrim("suspension_reason") <> '')
);
ALTER TABLE "access_assignments" ADD CONSTRAINT "access_assignments_revocation_record_check" CHECK (
  ("revoked_at" IS NULL AND "revoked_by_id" IS NULL AND "revocation_reason" IS NULL)
  OR ("revoked_at" IS NOT NULL AND "revoked_by_id" IS NOT NULL AND "revocation_reason" IS NOT NULL AND btrim("revocation_reason") <> '')
);
ALTER TABLE "access_assignments" ADD CONSTRAINT "access_assignments_status_dates_check" CHECK (
  ("status" NOT IN ('ACTIVE', 'SUSPENDED') OR "granted_at" IS NOT NULL)
  AND ("status" <> 'SUSPENDED' OR "suspended_at" IS NOT NULL)
  AND ("status" <> 'REVOKED' OR "revoked_at" IS NOT NULL)
);
ALTER TABLE "access_assignments" ADD CONSTRAINT "access_assignments_effective_range_check" CHECK (
  "effective_from" IS NULL OR "effective_until" IS NULL OR "effective_until" > "effective_from"
);

-- Participant profiles: participant accounts only; release certainty matches date.
ALTER TABLE "participant_profiles" ADD CONSTRAINT "participant_profiles_participant_account_check" CHECK ("account_category" = 'PARTICIPANT');
ALTER TABLE "participant_profiles" ADD CONSTRAINT "participant_profiles_release_date_check" CHECK (
  ("release_date_certainty" = 'UNKNOWN' AND "release_date" IS NULL)
  OR ("release_date_certainty" IN ('CONFIRMED', 'ESTIMATED') AND "release_date" IS NOT NULL)
);

-- Capability changes are attributable: the current row names who changed it
-- whenever it is enabled, and history keeps a real reason.
ALTER TABLE "participant_capabilities" ADD CONSTRAINT "participant_capabilities_attribution_check" CHECK (
  (("last_changed_at" IS NULL AND "last_changed_by_id" IS NULL) OR ("last_changed_at" IS NOT NULL AND "last_changed_by_id" IS NOT NULL))
  AND (NOT ("inquiries_enabled" OR "applications_enabled") OR "last_changed_by_id" IS NOT NULL)
);
ALTER TABLE "participant_capability_changes" ADD CONSTRAINT "participant_capability_changes_reason_check" CHECK (btrim("reason") <> '');

-- Organizations
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_ein_format_check" CHECK ("ein" IS NULL OR "ein" ~ '^[0-9]{2}-[0-9]{7}$');

-- Locations: public coordinates are both present (in range, with precision) or both absent.
ALTER TABLE "locations" ADD CONSTRAINT "locations_public_coordinates_check" CHECK (
  ("public_latitude" IS NULL AND "public_longitude" IS NULL AND "coordinate_precision" IS NULL)
  OR ("public_latitude" IS NOT NULL AND "public_longitude" IS NOT NULL AND "coordinate_precision" IS NOT NULL
      AND "public_latitude" BETWEEN -90 AND 90 AND "public_longitude" BETWEEN -180 AND 180)
);
ALTER TABLE "location_confidential_details" ADD CONSTRAINT "location_confidential_details_coordinates_check" CHECK (
  ("latitude" IS NULL AND "longitude" IS NULL)
  OR ("latitude" IS NOT NULL AND "longitude" IS NOT NULL AND "latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180)
);

-- Program locations: a research-only listing never permits in-app transactions.
ALTER TABLE "program_locations" ADD CONSTRAINT "program_locations_research_only_closed_check" CHECK (
  "participation_status" <> 'RESEARCH_ONLY' OR (NOT "inquiries_enabled" AND NOT "applications_enabled")
);

-- Listing versions: unknown facts never become zero; confirmed facts are complete.
ALTER TABLE "listing_versions" ADD CONSTRAINT "listing_versions_version_number_check" CHECK ("version_number" >= 1);
ALTER TABLE "listing_versions" ADD CONSTRAINT "listing_versions_recurring_cost_state_check" CHECK (
  ("recurring_cost_state" = 'UNKNOWN'
    AND "recurring_cost_min_cents" IS NULL AND "recurring_cost_max_cents" IS NULL
    AND "recurring_billing_period" IS NULL AND "recurring_cost_basis" IS NULL)
  OR ("recurring_cost_state" = 'CONFIRMED'
    AND "recurring_cost_min_cents" IS NOT NULL AND "recurring_cost_max_cents" IS NOT NULL
    AND "recurring_billing_period" IS NOT NULL AND "recurring_cost_basis" IS NOT NULL)
  OR "recurring_cost_state" = 'CONDITIONAL'
);
ALTER TABLE "listing_versions" ADD CONSTRAINT "listing_versions_recurring_cost_amounts_check" CHECK (
  ("recurring_cost_min_cents" IS NULL OR "recurring_cost_min_cents" >= 0)
  AND ("recurring_cost_max_cents" IS NULL OR "recurring_cost_max_cents" >= 0)
  AND ("recurring_cost_min_cents" IS NULL OR "recurring_cost_max_cents" IS NULL OR "recurring_cost_min_cents" <= "recurring_cost_max_cents")
  AND (("recurring_cost_min_cents" IS NULL AND "recurring_cost_max_cents" IS NULL) OR "recurring_billing_period" IS NOT NULL)
);
ALTER TABLE "listing_versions" ADD CONSTRAINT "listing_versions_upfront_cost_check" CHECK (
  (("upfront_cost_state" = 'UNKNOWN' AND "upfront_cost_cents" IS NULL)
    OR ("upfront_cost_state" = 'CONFIRMED' AND "upfront_cost_cents" IS NOT NULL)
    OR "upfront_cost_state" = 'CONDITIONAL')
  AND ("upfront_cost_cents" IS NULL OR "upfront_cost_cents" >= 0)
);
ALTER TABLE "listing_versions" ADD CONSTRAINT "listing_versions_published_review_check" CHECK (
  "status" <> 'PUBLISHED'
  OR ("reviewed_at" IS NOT NULL AND "reviewed_by_id" IS NOT NULL
      AND "published_at" IS NOT NULL AND "published_by_id" IS NOT NULL
      AND "last_valid_confirmation_at" IS NOT NULL)
);
ALTER TABLE "listing_versions" ADD CONSTRAINT "listing_versions_unpublished_at_check" CHECK ("status" <> 'UNPUBLISHED' OR "unpublished_at" IS NOT NULL);

-- Source evidence: dated, with a usable URL for public webpages.
ALTER TABLE "source_evidence" ADD CONSTRAINT "source_evidence_dated_check" CHECK ("retrieved_at" IS NOT NULL OR "confirmed_at" IS NOT NULL);
ALTER TABLE "source_evidence" ADD CONSTRAINT "source_evidence_url_check" CHECK ("source_url" IS NULL OR "source_url" ~ '^https?://');
ALTER TABLE "source_evidence" ADD CONSTRAINT "source_evidence_webpage_url_check" CHECK ("source_type" <> 'PUBLIC_WEBPAGE' OR "source_url" IS NOT NULL);
ALTER TABLE "source_evidence" ADD CONSTRAINT "source_evidence_field_key_check" CHECK (btrim("field_key") <> '');
