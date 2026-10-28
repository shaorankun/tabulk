-- CreateTable
CREATE TABLE "SavingsEvent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "mb" DOUBLE PRECISION NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "reversed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SavingsEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SavingsEvent_userId_occurredAt_idx" ON "SavingsEvent"("userId", "occurredAt");

-- CreateIndex
CREATE INDEX "SavingsEvent_userId_domain_idx" ON "SavingsEvent"("userId", "domain");

-- CreateIndex
CREATE INDEX "SavingsEvent_userId_url_reversed_idx" ON "SavingsEvent"("userId", "url", "reversed");

-- AddForeignKey
ALTER TABLE "SavingsEvent" ADD CONSTRAINT "SavingsEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
