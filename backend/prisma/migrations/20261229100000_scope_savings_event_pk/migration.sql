-- AlterTable
ALTER TABLE "SavingsEvent" DROP CONSTRAINT "SavingsEvent_pkey",
ADD CONSTRAINT "SavingsEvent_pkey" PRIMARY KEY ("userId", "id");
