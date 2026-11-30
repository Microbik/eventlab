-- CreateTable
CREATE TABLE "Note" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "x" DOUBLE PRECISION NOT NULL,
    "y" DOUBLE PRECISION NOT NULL,
    "width" DOUBLE PRECISION NOT NULL,
    "height" DOUBLE PRECISION NOT NULL,
    "content" TEXT NOT NULL DEFAULT '',
    "fill" TEXT NOT NULL DEFAULT '#ffffff',
    "zIndex" INTEGER NOT NULL DEFAULT 1,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Note_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Note_projectId_idx" ON "Note"("projectId");

-- AddForeignKey
ALTER TABLE "Note" ADD CONSTRAINT "Note_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Move existing board items onto the project canvas as notes
INSERT INTO "Note" ("id", "projectId", "type", "x", "y", "width", "height", "content", "fill", "zIndex", "createdById", "createdAt", "updatedAt")
SELECT item."id", board."projectId", item."type", item."x", item."y", item."width", item."height", item."content", item."fill", item."zIndex", item."createdById", item."createdAt", item."updatedAt"
FROM "BoardItem" item
JOIN "Board" board ON board."id" = item."boardId";

-- DropTable
ALTER TABLE "BoardItem" DROP CONSTRAINT "BoardItem_boardId_fkey";
DROP TABLE "BoardItem";

ALTER TABLE "Board" DROP CONSTRAINT "Board_projectId_fkey";
DROP INDEX "Board_projectId_key";
DROP TABLE "Board";

ALTER TABLE "BlockDefinition" DROP CONSTRAINT "BlockDefinition_projectId_fkey";
DROP TABLE "BlockDefinition";
