-- CreateIndex
CREATE INDEX "Session_userId_idx" ON "Session"("userId");

-- CreateIndex
CREATE INDEX "Group_sessionId_idx" ON "Group"("sessionId");

-- CreateIndex
CREATE INDEX "SavingsEvent_occurredAt_idx" ON "SavingsEvent"("occurredAt");
