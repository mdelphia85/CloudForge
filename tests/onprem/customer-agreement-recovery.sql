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
       (SELECT count(*) FROM customer_agreements a
         JOIN customer_agreement_publications p
           ON (p.organization_id,p.customer_id,p.agreement_id,p.publication)=(a.organization_id,a.customer_id,a.id,a.portal_publication)
         JOIN audit_events event ON event.organization_id=a.organization_id AND event.entity_id=a.customer_id
           AND event.details->>'agreementId'=a.id::text AND event.details->>'revision'=p.revision::text
        WHERE a.code='RESTORE-WARRANTY' AND p.revision=1
          AND p.summary='Customer-visible recovery warranty summary' AND event.action='customer.agreement.published') AS recovered_publications,
       (SELECT count(*) FROM customer_agreements a
         JOIN customer_agreement_attachments f
           ON (f.organization_id,f.customer_id,f.agreement_id,f.revision)
              =(a.organization_id,a.customer_id,a.id,a.approved_revision)
         JOIN customer_agreement_portal_files pf
           ON (pf.organization_id,pf.customer_id,pf.agreement_id,pf.publication,pf.revision,pf.attachment_id)
              =(a.organization_id,a.customer_id,a.id,a.portal_publication,f.revision,f.id)
         JOIN audit_events event ON event.organization_id=f.organization_id AND event.entity_id=f.customer_id
           AND event.details->>'fileId'=f.id::text AND event.action='customer.agreement.attachment_added'
        WHERE a.code='RESTORE-WARRANTY' AND f.file_name='restore-warranty.txt'
          AND f.file_data=decode('B00C','hex') AND f.sha256=encode(sha256(f.file_data),'hex')) AS recovered_documents,
       (SELECT count(*) FROM pg_class WHERE relname IN ('customer_agreements','customer_agreement_revisions','customer_agreement_coverage','customer_agreement_publications','customer_agreement_attachments','customer_agreement_portal_files')
           AND relrowsecurity AND relforcerowsecurity) AS protected_tables;
