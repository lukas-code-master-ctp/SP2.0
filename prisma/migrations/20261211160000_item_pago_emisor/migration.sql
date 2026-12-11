-- AlterEnum
ALTER TYPE "ItemStatus" ADD VALUE 'ESPERANDO_PAGO';
ALTER TYPE "ItemStatus" ADD VALUE 'EN_EMISOR';

-- AlterTable
ALTER TABLE "RequestItem" ADD COLUMN "externalRef" TEXT,
ADD COLUMN "paymentUrl" TEXT,
ADD COLUMN "paymentAmount" INTEGER,
ADD COLUMN "paymentExpiresAt" TIMESTAMP(3),
ADD COLUMN "externalSince" TIMESTAMP(3);
