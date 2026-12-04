SELECT (SELECT count(*) FROM customer_agreements agreement
          JOIN customer_agreement_revisions approved
            ON (approved.organization_id,approved.customer_id,approved.agreement_id,approved.revision)
               =(agreement.organization_id,agreement.customer_id,agreement.id,agreement.approved_revision)
          JOIN customer_agreement_revisions pending
            ON (pending.organization_id,pending.customer_id,pending.agreement_id,pending.revision)
               =(agreement.organization_id,agreement.customer_id,agreement.id,agreement.current_revision)
          JOIN customer_agreement_coverage covered
            ON (covered.organization_id,covered.customer_id,covered.agreement_id,covered.revision)
               =(approved.organization_id,approved.customer_id,approved.agreement_id,approved.revision)
          JOIN engineering_assets asset ON (asset.organization_id,asset.customer_id,asset.id)
               =(covered.organization_id,covered.customer_id,covered.asset_id)
          JOIN audit_events event ON event.organization_id=agreement.organization_id AND event.entity_id=agreement.customer_id
               AND event.details->>'agreementId'=agreement.id::text AND event.details->>'revision'=approved.revision::text
         WHERE agreement.code='RESTORE-WARRANTY' AND approved.coverage='Original coverage'
           AND approved.renew_on='2099-11-01' AND pending.coverage='Pending coverage'
           AND asset.asset_tag='RESTORE-ASSET' AND event.action='customer.agreement.approved') AS recovered_agreements,
       (SELECT count(*) FROM pg_class WHERE relname IN ('customer_agreements','customer_agreement_revisions','customer_agreement_coverage')
           AND relrowsecurity AND relforcerowsecurity) AS protected_tables;
