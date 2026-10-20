ALTER TABLE "Tab" ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;

UPDATE "Tab" t
SET "position" = s.rn
FROM (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY "groupId" ORDER BY "createdAt", id) - 1 AS rn
  FROM "Tab"
) s
WHERE t.id = s.id;

CREATE INDEX "Tab_groupId_position_idx" ON "Tab"("groupId", "position");
