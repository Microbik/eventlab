ALTER TABLE "User" ADD COLUMN "email" TEXT, ADD COLUMN "passwordHash" TEXT;
UPDATE "User" SET "email" = id || '@eventlab.local', "passwordHash" = 'scrypt:00:' || repeat('0', 64) WHERE "email" IS NULL;
ALTER TABLE "User" ALTER COLUMN "email" SET NOT NULL, ALTER COLUMN "passwordHash" SET NOT NULL;
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

CREATE TABLE "Session" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Project" ADD COLUMN "ownerId" TEXT;
UPDATE "Project" SET "ownerId" = (SELECT id FROM "User" ORDER BY "createdAt" LIMIT 1) WHERE "ownerId" IS NULL;
ALTER TABLE "Project" ALTER COLUMN "ownerId" SET NOT NULL;
ALTER TABLE "Project" ADD CONSTRAINT "Project_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "BlockDefinition" ADD COLUMN "projectId" TEXT;
UPDATE "BlockDefinition" SET "projectId" = (SELECT id FROM "Project" ORDER BY "createdAt" LIMIT 1) WHERE "projectId" IS NULL;
ALTER TABLE "BlockDefinition" ALTER COLUMN "projectId" SET NOT NULL;
ALTER TABLE "BlockDefinition" ADD CONSTRAINT "BlockDefinition_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
