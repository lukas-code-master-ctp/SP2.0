-- CreateTable
CREATE TABLE "CardVerificationCode" (
    "id" TEXT NOT NULL,
    "vendorCardId" TEXT NOT NULL,
    "fromPhone" TEXT,
    "toPhone" TEXT,
    "body" TEXT NOT NULL,
    "code" TEXT,
    "sentAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "usedAt" TIMESTAMP(3),

    CONSTRAINT "CardVerificationCode_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CardVerificationCode_vendorCardId_receivedAt_idx" ON "CardVerificationCode"("vendorCardId", "receivedAt");
