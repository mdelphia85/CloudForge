# CloudForge enterprise implementation sequence

Owner review pending. Use the seven delivery phases below with the original
eight specification phase identifiers retained in the requirements matrix.

1. Foundations — permissions and audit first, then jobs, import/export,
   integration contracts, retry and recovery. See [first-slice design](enterprise-foundation-phase-1-design.md).
2. Corporate administration — entities, departments, locations, governed
   documents, approvals and employee asset assignments.
3. Workforce — employee identity and effective-dated employment, time,
   availability and leave, qualifications, payroll interfaces and portals.
4. Recruitment — requisitions, careers, candidates, interviews, offers and
   explainable, human-reviewed assistance.
5. Lifecycle — idempotent conversion, onboarding, provisioning,
   offboarding, revocation and integration with operational scheduling.
6. Reporting and assistive AI — scoped reports, exports, scheduled work,
   cited retrieval, spend controls and offline-compatible options.
7. Acceptance — functional, performance, accessibility, security,
   migrations, recovery, pilot and commercial acceptance.

See the [gap analysis](enterprise-expansion-gap-analysis.md) for named
branches, model dependencies, per-stage acceptance and estimates.

## Owner decision package

| Decision | Options and proposed choice | Consequence and risk | Gate |
| --- | --- | --- | --- |
| Staging | Use an authorized isolated environment matching the intended deployment profile. Disposable CI remains available for repeatable fixture regressions. | Production-like routing, capacity and operational access remain unverified without a designated staging environment. | Technical release acceptance |
| Physical verification | Assign a representative pilot site and named operators for PLC/HMI, physical air gap and customer-held keys. | Simulation cannot measure physical isolation, custody or recovery transport time. | Final acceptance |
| Rollback baseline | Confirm first commercial release or provide a supported predecessor with exact app digest and matching configuration. Use the first-release recovery procedure until a supported predecessor is established. | Choosing an incompatible binary may leave the migrated schema unusable and force snapshot recovery. | Upgrade acceptance |
| Recovery targets | Propose connected RPO of 15 minutes and RTO of 60 minutes. Set separate site-specific targets for on-premises and air-gapped operation. | Retention, key access, alert routing and recovery infrastructure must support measurable targets. | Final acceptance |
| Pilot scope | Begin with a bounded manufacturing and industrial US pilot or choose a different jurisdiction and workflow. | Pilot scope changes permissions, integrations and legal review. | Customer-specific implementation |
| Sensitive data | Approve distinct roles and retention for employee, applicant, medical, identity and compensation data before real pilot records are stored. | Unapproved disclosure and retention rules create privacy and employment risks. | Sensitive-data implementation |
| Foundation implementation | Approve the exact base, phased first slice and acceptance criteria or request revisions. | Enterprise application work remains pending approval. | Implementation |

## Increment and release gates by phase

| Phase | Prerequisites and dependency order | Exit evidence |
| --- | --- | --- |
| Foundations | Approved authority model → policy schema and audit → typed job and idempotency contracts → import and export → retry and dead-letter recovery. Integrate with existing tenant transactions and admin surfaces. | Two-tenant policy and field tests pass. Rerunning a queued operation with the same key produces one persisted effect. Restore preserves policy and audit integrity. Offline setup remains viable. |
| Corporate administration | Foundation policies → entity, department and location relationships → document metadata and approvals → asset association. Reuse engineering storage and scanning boundaries after access review. | Create, approve, change and archive records using delegated scopes. A denied user cannot download attachments. Migrate and restore the organization hierarchy. |
| HR and workforce | Corporate scope → effective-dated employee records → leave, scheduling and time → payroll exchange and reconciliation → employee and manager views. | Changes appear in correct periods, concurrent approvals are consistent, unauthorized sensitive values are absent, and approved provider fixtures reconcile rejects and duplicates. Employment and payroll review precede pilot use. |
| Recruitment and hiring | Approved applicant boundary → requisition and portals → interview stages → offers and reviewed assistance. Keep applicant documents isolated from employee records. | An applicant can complete an accessible journey. Status and transitions are auditable. A recruiter cannot publish an unapproved offer or receive protected employee fields. Validate candidate retention before pilot. |
| Employee lifecycle | Approved offer and workforce identity → idempotent conversion → onboarding and provisioning → revocation and offboarding. Connect assets, training and operational scheduling through explicit contracts. | Retry conversion without duplicate employees. Handle provisioning failures, verified revocation, asset return and reconciliation without losing history. |
| Reporting and assistive AI | Scoped data contracts → authorized report queries and exports → asynchronous jobs and schedules → traceable optional AI and spend controls. | Two-tenant reports reconcile to source records. A revoked user cannot download a queued export. Verify cited AI sources and human approval, and verify offline behavior for locally supported functions. |
| Enterprise acceptance | Exact release artifact covering scoped phases → fixture, browser, accessibility, recovery and load regressions → authorized staging → pilot and independent review. | Migrations and recovery rehearsed, sustained measurements disclosed with environment limits, customer workflows accepted and commercial authorization written. |

The current 74–133 engineer-week preliminary program estimate remains
subject to full requirement reconciliation. Any stage involving provider
connectors requires an authorized test environment and contract review
before selecting integration milestones.

### Approval baseline and recovery proposals

Confirm the verified commercial base at approval. The current engineering checkpoint is `df24a557dddb55f72a6f8dda69298c34eb3b4c45`
for `feature/cloudforge-enterprise-foundation-phase-1` after dependency
reconciliation. The five standard CI jobs passed in
[run 47406680162](https://github.com/mdelphia85/CloudForge/actions/runs/47406680162).
Approve the four increments in the design together
with delegated authority, sensitive-data rules and scoped rollback checks.
The matrix guide enumerates 165 enriched requirements and links the complete
owner specification. Remaining dependency reconciliation is an
implementation planning gate.

Recommend first formal commercial release treatment. Retain Railway's
active main commit `499440f14b4e58c0a72c43248ba580a630cce5f1` as evidence
of current production source. The matching deployment image digest and
backup/migration compatibility require confirmation before rollback use.

Propose connected RPO 15 minutes and RTO 60 minutes, with recoverable
write capture or backups at least every 15 minutes and nightly encrypted
full backups retained 30 days subject to policy. Propose on-premises RPO
one hour and RTO four hours where local backup storage exists. Propose
air-gapped RPO one operational shift and RTO one business day, including
media movement and dual custody. Test these before accepting. Designate
a site operations lead and security contact for alerts, and two authorized
customer custodians for offline recovery keys.

Authorize a disposable app and PostgreSQL topology matching intended
versions, TLS termination, audited network access, approved connection
limits, isolated scanner and backup storage. Validate synthetic load
and restore to a separate destination. Select actual PLC/HMI equipment
and verified offline transfer media for physical acceptance. Obtain a
quote after selecting topology. No resources were provisioned.

### Consolidated qualification inputs

Authorize a disposable topology matching the supported PostgreSQL 18
deployment configuration, with TLS, scoped app credentials, the expected
connection limits, a pinned offline scanner and separate encrypted recovery
storage. The initial comparison fixture used two CPUs and 8 GiB. Qualify
higher concurrency and a two-hour workload with enough disk headroom for
WAL, rollback fixtures, archived signatures and periodic diagnostics.
Select the environment and region before requesting pricing.

Confirm first formal commercial release treatment or provide an approved
predecessor digest and compatible configuration. Designate an isolated
PLC/HMI pilot and two offline key custodians, approve transfer and
separate-site restoration procedures, and confirm or revise the proposed
RPO, RTO, retention and alert policies. Approve delegated authority, data
classification and the four foundation increments separately from future
reporting, search, export and AI implementation. Production release needs
the physical, independent, legal and customer acceptance already listed.

Reuse the commercial SOP Builder for governed operating procedures. The
corporate and workforce slices add new document or training ownership only
where the existing revision and acknowledgement contracts are insufficient.
Treat diagnostics approval, access and revocation as independently enforced
customer boundaries. Use migration 035 provisionally for the first approved
enterprise increment, after verifying the migration head on its actual base.

For first-slice exit, retain an exact-SHA route census, denied-role evidence,
responsive and keyboard screenshots, matched policy latency, versioned
migration and restore evidence, and an exercised offline runbook. Each
confirmed defect requires a reproducible regression before closure.
