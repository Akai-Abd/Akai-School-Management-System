CREATE TABLE "SchoolModuleRecord" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "schoolId" UUID NOT NULL,
    "module" VARCHAR(32) NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "fields" JSONB NOT NULL DEFAULT '{}',
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    "archivedAt" TIMESTAMPTZ(6),
    CONSTRAINT "SchoolModuleRecord_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SchoolModuleRecord_schoolId_module_updatedAt_idx"
ON "SchoolModuleRecord"("schoolId", "module", "updatedAt");

ALTER TABLE "SchoolModuleRecord"
ADD CONSTRAINT "SchoolModuleRecord_schoolId_fkey"
FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SchoolModuleRecord"
ADD CONSTRAINT "SchoolModuleRecord_createdById_fkey"
FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SchoolModuleRecord" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SchoolModuleRecord" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON "SchoolModuleRecord"
USING ("schoolId" = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
WITH CHECK ("schoolId" = NULLIF(current_setting('app.current_school_id', true), '')::uuid);
