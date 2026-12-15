-- Provider delivery and the provider intake inbox (PRD sections 9, 12, 13, 15 and 23), step 1 of 2. Additive: the five new
-- enums and the two enum values the sensitive-access log needs for a provider's logged opening of a delivered item. The
-- values are only used by the next migration (a value added here cannot be used in the same transaction).

-- CreateEnum
CREATE TYPE "DeliveryKind" AS ENUM ('APPLICATION', 'INQUIRY');

-- CreateEnum
CREATE TYPE "DeliveryStatus" AS ENUM ('PENDING', 'HELD', 'DELIVERED', 'CANCELLED', 'FAILED');

-- CreateEnum
CREATE TYPE "DeliveryAttemptOutcome" AS ENUM ('DELIVERED', 'HELD', 'ERROR');

-- CreateEnum
CREATE TYPE "DeliveryTrigger" AS ENUM ('AUTOMATIC', 'RETRY_REQUESTED');

-- CreateEnum
CREATE TYPE "WithdrawalStage" AS ENUM ('BEFORE_REVIEW_DECISION', 'BEFORE_DELIVERY');

-- AlterEnum
ALTER TYPE "SensitiveRecordType" ADD VALUE 'PROVIDER_INBOX_ITEM';

-- AlterEnum
ALTER TYPE "SensitiveAccessAction" ADD VALUE 'OPENED_BY_PROVIDER';
