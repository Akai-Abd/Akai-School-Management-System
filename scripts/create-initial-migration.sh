#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"
MIGRATION_DIR="prisma/migrations/0001_initial"
if [ -e "$MIGRATION_DIR/migration.sql" ]; then
  echo "Initial migration already exists at $MIGRATION_DIR/migration.sql" >&2
  exit 1
fi
mkdir -p "$MIGRATION_DIR"
npx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script > "$MIGRATION_DIR/migration.sql"
cat >> "$MIGRATION_DIR/migration.sql" <<'SQL'

-- Tenant data is isolated at the database boundary as well as in the API.
DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['SchoolClass','Section','Student','StudentAttendance','Invoice','Payment','PaymentAllocation','DocumentSequence','StudentCredit','AuditLog','FinancialEvent','SchoolModuleRecord'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('CREATE POLICY tenant_scope ON %I USING ("schoolId" = NULLIF(current_setting(''app.current_school_id'', true), '''')::uuid) WITH CHECK ("schoolId" = NULLIF(current_setting(''app.current_school_id'', true), '''')::uuid)', table_name);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION reject_append_only_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'append-only records cannot be changed';
END $$;
CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION reject_append_only_change();
CREATE TRIGGER financial_events_append_only BEFORE UPDATE OR DELETE ON "FinancialEvent" FOR EACH ROW EXECUTE FUNCTION reject_append_only_change();
SQL
echo "Created $MIGRATION_DIR/migration.sql"
