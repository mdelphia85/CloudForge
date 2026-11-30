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
