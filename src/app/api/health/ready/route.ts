import { NextResponse } from "next/server";
import { getPool } from "@/server/db";
import { engineeringScannerReady } from "@/server/engineering-file-security";
import { assertOfflineLicenseClockHealthy } from "@/server/offline-license-clock";

// Keep the readiness schema contract current when adding migrations.
const requiredMigrations = [
  "001_inventory_foundation.sql",
  "002_auth_login_attempts.sql",
  "003_phase2_operations.sql",
  "004_phase3_manufacturing_change_control.sql",
  "005_phase3_review_corrections.sql",
  "006_phase4_equipment_maintenance_telemetry.sql",
  "007_phase5_account_controls.sql",
  "008_phase5_equipment_alarms.sql",
  "009_phase5_failed_login_audit.sql",
  "010_phase5_industrial_gateways.sql",
  "011_phase5_alarm_source_state.sql",
  "012_organization_foundation.sql",
  "013_engineering_direct_uploads.sql",
  "014_session_organization_binding.sql",
  "015_cross_organization_references.sql",
  "016_tenant_row_security.sql",
  "017_organization_business_keys.sql",
  "018_explicit_memberships_and_invitations.sql",
  "019_inventory_auto_reorder.sql",
  "020_totp_mfa_recovery.sql",
  "021_mfa_device_recovery.sql",
  "022_tenant_audit_visibility.sql",
  "023_inventory_movement_tenant_keys.sql",
  "024_operational_tenant_idempotency.sql",
  "025_password_recovery.sql",
  "026_sop_builder.sql",
  "027_remote_diagnostics.sql",
  "028_customer_relationship_management.sql",
  "029_maintenance_workflow.sql",
  "030_customer_quotes.sql",
  "031_customer_portal_access.sql",
  "032_customer_quote_service.sql",
  "033_maintenance_attachments.sql",
  "034_customer_agreements.sql",
  "035_maintenance_material_reservations.sql",
  "036_customer_agreement_publication.sql",
  "037_platform_owner_database_boundary.sql",
  "038_customer_agreement_attachments.sql",
  "039_customer_agreement_portal_files.sql",
  "040_field_service_update_retries.sql",
  "041_maintenance_plan_source.sql",
  "042_diagnostic_customer_scope.sql",
  "043_customer_agreement_deadline_acknowledgements.sql",
  "044_equipment_downtime_replay.sql",
  "045_customer_quote_portal.sql",
  "046_offline_license_clock.sql",
  "047_field_service_labor.sql",
  "048_field_service_closure.sql",
];

function readinessResponse(ready: boolean) {
  return NextResponse.json({ status: ready ? "ready" : "not_ready", service: "cloud-forge" }, {
    status: ready ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function GET() {
  try {
    const result = await getPool().query<{ applied: number }>(
      "SELECT count(*)::int AS applied FROM schema_migrations WHERE name = ANY($1::text[])",
      [requiredMigrations],
    );
    if (result.rows[0]?.applied !== requiredMigrations.length) {
      return readinessResponse(false);
    }
    await assertOfflineLicenseClockHealthy();
    // The irreversible commercial activation is a separate, audited database
    // operation. The app and database activation gates MUST agree.
    const activated = await getPool().query<{exists:boolean}>(
      "SELECT to_regclass('public.platform_commercial_activations') IS NOT NULL AS exists",
    );
    const multiEnabled=process.env.CLOUDFORGE_MULTI_ORGANIZATION_ENABLED==="true";
    const activationRecorded=activated.rows[0]?.exists
      ? (await getPool().query<{ count: number }>(
          "SELECT COUNT(*)::int AS count FROM platform_commercial_activations",
        )).rows[0]?.count===1
      : false;
    if (multiEnabled !== activationRecorded) {
      return readinessResponse(false);
    }
    if (!await engineeringScannerReady()) {
      return readinessResponse(false);
    }
    if (multiEnabled) {
      if (process.env.CLOUDFORGE_LICENSE_ENFORCEMENT_REQUIRED!=="true" ||
          process.env.CLOUDFORGE_MFA_REQUIRED!=="true" ||
          !/^[0-9a-fA-F]{64}$/.test(process.env.CLOUDFORGE_MFA_ENCRYPTION_KEY ?? "")) {
        return readinessResponse(false);
      }
      const db = await getPool().query<{superuser:boolean;bypass:boolean}>(
        "SELECT rolsuper AS superuser,rolbypassrls AS bypass FROM pg_roles WHERE rolname=current_user",
      );
      const role=db.rows[0];
      const singleton=await getPool().query<{exists:boolean}>(
        "SELECT to_regclass('public.organizations_single_installation_only') IS NOT NULL AS exists",
      );
      const staleDefaults=await getPool().query<{count:number}>(
        `SELECT COUNT(*)::int AS count FROM pg_class c
         JOIN pg_namespace n ON n.oid=c.relnamespace
         JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname='organization_id'
         LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
         WHERE n.nspname='public' AND c.relkind='r' AND c.relrowsecurity
           AND (d.oid IS NULL OR pg_get_expr(d.adbin,d.adrelid) NOT LIKE '%cloudforge_current_org%')`,
      );
      if (!role || role.superuser || role.bypass ||
          singleton.rows[0]?.exists ||
          staleDefaults.rows[0]?.count!==0) {
        return readinessResponse(false);
      }
    }
    return readinessResponse(true);
  } catch {
    console.error("Readiness check failed.");
    return readinessResponse(false);
  }
}
