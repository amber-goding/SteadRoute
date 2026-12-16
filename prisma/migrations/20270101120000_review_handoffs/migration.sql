-- CreateTable
CREATE TABLE "review_handoffs" (
    "id" UUID NOT NULL,
    "inquiry_id" UUID,
    "application_id" UUID,
    "owner_id" UUID NOT NULL,
    "owner_revision" INTEGER NOT NULL CHECK ("owner_revision" >= 0),
    "authorization_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT review_handoff_valid CHECK (num_nonnulls(application_id,inquiry_id)=1 AND revision>0 AND length(btrim(reason))>0),
    CONSTRAINT "review_handoffs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "review_handoffs_application_id_revision_key" ON "review_handoffs"("application_id", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "review_handoffs_inquiry_id_revision_key" ON "review_handoffs"("inquiry_id", "revision");

-- AddForeignKey
ALTER TABLE "review_handoffs" ADD CONSTRAINT "review_handoffs_inquiry_id_fkey" FOREIGN KEY ("inquiry_id") REFERENCES "inquiry_review_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_handoffs" ADD CONSTRAINT "review_handoffs_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "application_review_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_handoffs" ADD CONSTRAINT "review_handoffs_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "access_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_handoffs" ADD CONSTRAINT "review_handoffs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "access_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
