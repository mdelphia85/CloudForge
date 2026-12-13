import "server-only";
import type { PoolClient } from "pg";

export type EquipmentAgreementReference = {
  id:string; code:string; kind:"contract"|"service"|"maintenance"|"warranty";
  revision:number; effectiveOn:string; expiresOn:string; scope:"equipment"|"facility";
};

export async function listEffectiveEquipmentAgreements(client:PoolClient,organizationId:string,assetId:string) {
  const {rows}=await client.query<EquipmentAgreementReference>(
    `SELECT a.id,a.code,a.kind,r.revision,
       r.effective_on::text AS "effectiveOn",r.expires_on::text AS "expiresOn",
       CASE WHEN matches.equipment THEN 'equipment' ELSE 'facility' END AS scope
     FROM engineering_assets e
     JOIN customers c ON (c.organization_id,c.id)=(e.organization_id,e.customer_id)
     JOIN customer_agreements a ON (a.organization_id,a.customer_id)=(c.organization_id,c.id)
     JOIN customer_agreement_revisions r
       ON (r.organization_id,r.customer_id,r.agreement_id,r.revision)=(a.organization_id,a.customer_id,a.id,a.approved_revision)
     CROSS JOIN LATERAL (
       SELECT bool_or(coverage.asset_id=e.id) AS equipment,
         bool_or(coverage.facility_id=e.customer_facility_id) AS facility
       FROM customer_agreement_coverage coverage
       WHERE (coverage.organization_id,coverage.customer_id,coverage.agreement_id,coverage.revision)
         =(a.organization_id,a.customer_id,a.id,a.approved_revision)
       AND (coverage.asset_id=e.id OR coverage.facility_id=e.customer_facility_id)
     ) matches
     WHERE e.organization_id=$1 AND e.id=$2 AND c.status='active' AND a.archived_at IS NULL
       AND (clock_timestamp() AT TIME ZONE 'UTC')::date BETWEEN r.effective_on AND r.expires_on
       AND (matches.equipment OR matches.facility)
     ORDER BY a.kind,a.code LIMIT 200`,[organizationId,assetId],
  );
  return rows;
}
