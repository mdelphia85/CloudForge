# CloudForge commercial release decision — go/no-go checklist

**Current decision: NO-GO.** The working branches contain substantial release
controls and automated tests, but a green CI build is NOT production/customer
authorization. This checklist is the evidence register for a documented
launch decision, not a declaration of compliance or certification.

## Product and licensing scope

CloudForge is a deployment-neutral industrial operations/ERP platform with:
- Shared multi-organization cloud SaaS (independent tenant membership, signed
  license, seat and module entitlements, data isolation)
- Dedicated cloud installation
- Customer-managed on-premises installation
- Customer air-gapped installation with locally verifiable offline license

**All organizations must have individual licenses.** Platform owners provision,
sign and install customer licenses; they must never gain customer operational
membership merely by creating the organization. Customer admins manage their
own users. Tenant suspension must affect only its organization, and account
recovery must not give an unrelated organization's administrator access.

The engineering library includes direct upload and controlled revisions for
**PLC code, HMI code, electrical schematics and mechanical schematics**, plus
equipment registration on the same screen. Controlled field-service downloads
must not be confused with authorization to make live PLC changes. Auto Reorder
is an optional per-item **ON/OFF** feature that creates internal purchasing
requests; outside purchasing needs separate human approval.

## Automated technical evidence

Automated passing tests demonstrate implementation behavior, not a complete
security audit. Confirm that the HEAD commit being released matches the
tested commit, and preserve GitHub Actions run evidence.

- [ ] Consolidated release-candidate CI: lint, TypeScript, unit, dependency
  audit, production build, disposable PostgreSQL integration tests and actual
  on-prem container smoke tests all pass on the **same SHA**
- [ ] Commercial activation preflight on a non-production database
- [ ] Two *separately licensed* organizations with the **same SKUs** and
  deliberately crossed IDs, testing zero leakage of inventory, users, projects,
  engineering binary files, purchasing, telemetry and audit records
- [ ] Restricted PostgreSQL `NOSUPERUSER NOBYPASSRLS` account and FORCE RLS
  enforcement on all customer-owned tables
- [ ] Individual signed-license seat limits, module entitlements, expiry,
  renewal, suspension and offline signature validation; test negative paths
- [ ] MFA enrollment, authenticator sign-in, code replay rejection and
  one-time recovery codes; verify operational access is blocked without MFA;
  test authenticator replacement using a recovery-code-authenticated session,
  rotation of all recovery codes and revocation of older sessions
- [ ] File upload/download hash integrity and malware detection; verify
  all four engineering file categories and existing revisions
- [ ] Per-item Auto Reorder off by default, one open request maximum,
  no duplicate on transfers, disable without destroying existing requests
- [ ] Restored disposable database retains engineering-file bytes, inventory,
  audit history, membership records and installed licenses

## Regression evidence — 2026-11-28

GitHub Actions run [46123748884](https://github.com/mdelphia85/CloudForge/actions/runs/46123748884) returned five successful jobs on the tested source SHA `7e12cddb96bff8f8be8fd9f0118a2da30730d11a` after a rerun request: dependency audit, production build, PostgreSQL integration, lint/typecheck/unit tests, and on-premises container/database-role smoke test. This evidence applies to that source SHA only; repeat CI on the final release SHA. No staging or external acceptance is implied.

### Additional verified evidence — CI #200

[Run 46173939399](https://github.com/mdelphia85/CloudForge/actions/runs/46173939399), source SHA `0d241da9c5e585c224905e05d34e6a4f3cdddc76`: all five jobs passed, including 176 integration tests across 27 files. The on-premises job verified standard and age-encrypted recovery with SHA-256 and byte-length assertions, then restarted the existing installation using preloaded images, no build or pull, and a Docker internal network. The application readiness endpoint passed. This is an isolated-network restart test, not physical air-gap acceptance; offline licensing, scanner signature maintenance and fresh installation from offline media remain separate gates.

## Commercial readiness execution register — 2026-11-29

Baseline source SHA: `dd86ac22862c2d64580554b45e442d3e228f2bc6`.
Inspected the execution logs for all five jobs in each candidate run:
[46175482421](https://github.com/mdelphia85/CloudForge/actions/runs/46175482421),
[46181247973](https://github.com/mdelphia85/CloudForge/actions/runs/46181247973),
[46191414372](https://github.com/mdelphia85/CloudForge/actions/runs/46191414372),
and [46214007769](https://github.com/mdelphia85/CloudForge/actions/runs/46214007769).
The latest baseline run reported 52 application unit tests, 6 gateway tests,
and 176 PostgreSQL integration tests passed. Lint and typecheck completed,
the production build compiled, and both production-only npm audits reported
zero vulnerabilities. The application install log reported seven moderate
findings in the full dependency tree. These audit results do not cover
container images, external review, or operational acceptance.

### Gate 1 — Offline activation and renewal

- **VERIFIED PASS (simulated network isolation, baseline SHA).** Signed
  activation and renewal succeeded via HTTP on an internal Docker network.
  The renewed license was still installed after stopping and restarting the
  application with preloaded images and no pulls or builds.
  [On-premises smoke job](https://github.com/mdelphia85/CloudForge/actions/runs/46214007769/job/141193816758)
- **VERIFIED PASS (local working tree).** The signed-license integration
  tests cover organization and signature validation, seat and module policy,
  unauthorized installation, replay, suspension, and audit history. The
  extended HTTP-handler test uses a controlled application clock to check the
  final millisecond of grace, enforcement at the 30-day boundary, renewal
  after expiration, suspension and restoration, and recovery of the same
  inventory record.
  `TEST_DATABASE_URL=postgresql://cloudforge_test@127.0.0.1:55432/cloudforge_test npm run test:integration -- tests/integration/licensing-foundation.test.ts tests/integration/license-enforcement.test.ts`
  returned 5 passed, 0 failed, 0 skipped on Node 24 and a disposable
  loopback PostgreSQL instance. The initial run failed one test because the
  handler harness supplied its generic test path with licensing enforcement
  enabled. The retest used the actual platform-license route path.
- **VERIFIED PASS (local regression).** `npm test` passed 52 tests.
  `XDG_CONFIG_HOME=/tmp/cloudforge-opc-config npm test --prefix gateway`
  passed 6 tests. With the same XDG setting and loopback
  `TEST_DATABASE_URL`, `npm run test:integration` passed 175 tests with
  1 scanner test skipped by its existing opt-in setting. The first full local
  integration run failed the OPC UA test because its default certificate
  directory was unwritable. The rerun used a writable disposable directory.
  `npm run lint` reported zero errors and one existing navigation warning.
  `npm run typecheck` and `NEXT_TELEMETRY_DISABLED=1 npm run build -- --webpack`
  exited successfully. The local default Turbopack build failed when its
  CSS worker attempted to bind a socket. Baseline CI compiled with the default
  builder. Both `npm audit --omit=dev --audit-level=high` and its
  `--prefix gateway` equivalent reported zero vulnerabilities.
- The platform license API previously accepted a newer signed license even
  when it could not authorize operations at installation time. It now
  rejects not-yet-active and fully expired replacements before inserting
  either license or event rows. Reposting the exact installed license stays
  idempotent. The extended integration test exercises both rejected states
  and confirms the license remains usable before its original expiry.
- **VERIFIED IN ISOLATION.** The disconnected profile now persists
  PostgreSQL time observations independently of business transactions.
  The isolated restart and encrypted restore exercise preserved the
  checkpoint and rejected a simulated rollback. Trusted site clock and
  full-device or old-snapshot recovery still require physical acceptance.
- **BLOCKED — HUMAN ACCEPTANCE.** Verify physical disconnection and offline
  operational procedures on customer-representative hardware.

Gate 1 change SHA: `b5b7f38b645c76534efbac1099dd5302b88cb447`.
[CI run 46230037245](https://github.com/mdelphia85/CloudForge/actions/runs/46230037245)
completed all five jobs. Execution logs reported 52 unit, 6 gateway, and
176 PostgreSQL integration tests passed, with zero failures or skips, and
confirmed the default Turbopack production build. The
[on-premises job](https://github.com/mdelphia85/CloudForge/actions/runs/46230037245/job/141243575624)
confirmed isolated activation, renewal, persistence after application restart,
plain and encrypted database recovery, and engineering file integrity.

### Gate 2 — Offline antivirus maintenance

- **VERIFIED PASS (local Docker network isolation).** The default ClamAV
  entrypoint attempted FreshClam and failed when the signature server TLS
  connection failed. The offline Compose override starts clamd directly from
  preloaded signatures and requires a site-selected maximum signature age.
  With an internal-only network and no build or pull, ClamAV
  `1.5.5/28191` responded to ping, accepted clean input, and reported
  `Eicar-Test-Signature FOUND` for the harmless scanner fixture.
- **VERIFIED PASS (offline signature import and negative startup tests).**
  On a Docker container with `--network none --pull never`, copied the three
  bundled CVD files and their detached signature files into a disposable
  volume, then verified that clamd could load that volume read-only and
  reported database version 28191. The initial readiness window was too short
  during concurrent scanner starts. The running scanner subsequently returned
  PONG and the expected database version. Startup with
  `--fail-if-cvd-older-than=1` rejected the bundled database as too old, and
  startup with a deliberately malformed CVD failed to parse it.
- **VERIFIED PASS (offline signature update).** `sigtool --info` reported
  successful verification for vendor daily databases 28184 and 28191.
  Started the same ClamAV 1.5.5 image twice with `--network none --pull never`,
  switching from a read-only volume holding version 28184 to one holding
  version 28191. The daemon returned PONG each time and `clamdscan --version`
  confirmed the expected active database.
- **VERIFIED PASS (focused local integration).** With
  `CLOUDFORGE_CI_REAL_SCANNER=true` and the Gate 1 disposable loopback database,
  `npm run test:integration -- tests/integration/engineering-direct-uploads.test.ts tests/integration/engineering-file-security.test.ts`
  passed 15 tests before adding the configured-scanner outage assertion.
  The real scanner rejected EICAR through both multipart upload paths,
  accepted clean input, and accepted a 50 MiB direct upload whose complete
  bytes and revision count were confirmed in PostgreSQL. CI now runs
  clamd with its bundled signatures using the same direct startup command.
- **VERIFIED PASS (local regression and recovery).** The complete integration
  suite with `CLOUDFORGE_CI_REAL_SCANNER=true` passed all 177 tests with no
  failures or skips, including a refused scanner connection that returned 503
  and preserved the document count, followed by successful upload after the
  scanner endpoint was restored. The isolated scanner returned PONG after
  `docker stop` and `docker start`. Lint and TypeScript checks completed
  and the 52 application unit tests passed.
- **NOT EXECUTED.** Continuous stale-signature enforcement across a running
  scanner, real vendor project archives, and physical customer-site transfer
  and custody have separate acceptance requirements. The startup age check
  does not provide ongoing alerting.

Gate 2 change SHA: `00881772ec409c4ce1a049f9a871c2af5a8fd6db`.
[CI run 46230608459](https://github.com/mdelphia85/CloudForge/actions/runs/46230608459)
completed all five jobs. The
[PostgreSQL job](https://github.com/mdelphia85/CloudForge/actions/runs/46230608459/job/141245327718)
reported ClamAV 1.5.5 with database 28191 and 177 passed integration tests.
The unit and gateway job reported 52 and 6 passed, respectively.

### Gate 3 — Fresh air-gapped installation

- **VERIFIED PASS (local configuration and application regression).**
  `docker compose -f compose.yaml -f deploy/onprem/compose.airgap.yaml -f deploy/onprem/compose.offline-scanner.yaml --profile commercial config --format json`
  confirmed an internal network, no published ports, and no automatic image
  pulls. The new readiness test initially received HTTP 200 for a licensed
  single-organization installation with an unavailable mandatory scanner.
  The readiness check now probes whenever scanning is required. The full
  auth integration file passed all 22 tests on a disposable loopback database.
  The full scanner-enabled PostgreSQL regression passed 178 tests with zero
  failures or skips. The 52 unit tests, lint, and TypeScript checks completed.
- **BLOCKED — ENVIRONMENT OR TOOL RESTRICTION (local container execution).**
  The local Docker storage driver returned `no space left on device` twice
  while extracting the pinned major-version PostgreSQL image, including after
  removing the older disposable scanner image. Candidate CI has a separate
  Docker runner and is configured to execute the fresh-install test there.
- **VERIFIED PASS (GitHub Actions, simulated air gap).** The fresh-install smoke test starts
  a separate Compose project with empty volumes and invokes
  `up -d --no-build --pull never`. It asserts network attachments and lack of
  a default IPv4 route, migrations, restricted database role, MFA enrollment,
  offline licensing, inventory persistence after restart, scanner outage
  behavior, and restore into a separate disposable database. The stand-alone
  smoke command is `node tests/onprem/fresh-airgap-install.mjs /tmp/cloudforge-ci-private.pem`
  after preloading fixtures and images.
  [On-premises job 141247151261](https://github.com/mdelphia85/CloudForge/actions/runs/46231197823/job/141247151261)
  confirmed these assertions. Source SHA `35bc5a4121718f7c70a78bdb26d93965391f539a`
  passed all five jobs, including 178 integration, 52 application unit,
  and 6 gateway tests. Restore checks in the fresh project covered stored
  license and MFA records. Customer-held recovery keys and post-restore MFA
  authentication remain part of the disaster recovery gate.
- **BLOCKED — HUMAN ACCEPTANCE.** Verify physical host disconnection, offline
  media custody, and the approved internal proxy on a customer-representative
  installation.

### Gate 4 — Account and MFA recovery

- **FAILED, then corrected locally.** The focused pre-fix run of
  `tests/integration/mfa-security.test.ts` reported 7 passed and 1 failed.
  The login route consumed a valid one-time recovery code in a separate
  transaction. When the account had no active organization, no session was
  issued and the code was lost. MFA verification, session issuance,
  recovery-code consumption, and the associated audit writes now commit
  together. A recovery audit event uses the organization selected for the
  session. The first retest of this file and `tests/integration/auth.test.ts`
  passed 30 tests with zero failures or skips.
- **FAILED, then corrected locally.** The first broad regression reported
  three dependent invitation test failures and a TypeScript signature error
  because the shared failure-counter helper temporarily required a transaction
  argument. The helper now accepts the login transaction and preserves its
  existing default query behavior for organization invitations.
- **VERIFIED PASS (local regression).** The complete PostgreSQL suite with
  the real scanner enabled returned 181 passed, zero failed or skipped.
  The assertions cover one successful session under concurrent reuse,
  tenant-attributed audit events, the eight-attempt recovery-code throttle,
  resumed sign-in after expiry of the lock, and recovery with a saved code
  and password when the original encryption key is unavailable. The
  existing tests cover setup authorization, replay, recovery-code rotation
  and session revocation. Lint, TypeScript, 52 application unit tests and
  six gateway tests completed.
- **BLOCKED — HUMAN ACCEPTANCE.** A complete identity-recovery procedure
  needs approved identity-proofing and dual-approval rules, an authorized
  credential delivery model for connected and disconnected sites, and
  accountable recovery personnel. The repository has no supported password
  reset or recovery route when the customer has lost all MFA credentials.
  Signing-key loss and compromise exercises require authorized key custody,
  public-key replacement and license reissuance policy. Commercial
  approval requires an independently reviewed recovery drill.

Gate 4 change SHA: `e758f4fdc4b0228723f64e770273aab1adb338fa`.
[CI run 46231847523](https://github.com/mdelphia85/CloudForge/actions/runs/46231847523)
passed all five jobs. The
[PostgreSQL job](https://github.com/mdelphia85/CloudForge/actions/runs/46231847523/job/141249165293)
reported 181 passed, including 10 MFA and 10 invitation tests. The
[on-premises job](https://github.com/mdelphia85/CloudForge/actions/runs/46231847523/job/141249165518)
also confirmed cold-start MFA and license activation.

### Gate 5 — Commercial cloud staging

- **VERIFIED PASS (disposable local staging).** Built the production
  standalone server with `NEXT_TELEMETRY_DISABLED=1 npm run build -- --webpack`.
  `NODE_EXTRA_CA_CERTS=/tmp/cloudforge-stage-tls.crt node /tmp/cloudforge-stage.mjs`
  applied all 21 migrations to a fresh local database and verified two Node
  24 server processes behind a round-robin TLS proxy. The TLS client trusted
  the explicitly generated test certificate. Tested liveness, readiness,
  anonymous denial, exact-origin enforcement, secure cookies, licensing
  before and after activation, and clean ClamAV-scanned file persistence with
  SHA-256 verification. All 32 TLS requests returned their expected statuses.
  Twenty concurrent inventory reads succeeded across
  both backends, with six database connections observed under a ceiling of
  three per process. No paid infrastructure was used.
- The app now sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`
  and `Referrer-Policy: strict-origin-when-cross-origin` and suppresses
  `X-Powered-By`. The container smoke client asserts these headers. The
  local scanner-enabled full regression passed 181 integration, 52 unit and
  6 gateway tests, with zero failures or skips. Lint and typecheck completed.
- **BLOCKED — ENVIRONMENT OR TOOL RESTRICTION.** A managed cloud staging
  environment using the intended load balancer, TLS certificate and HSTS
  policy, managed database and pooler, storage policy, and background
  process supervision was unavailable. The local proxy and existing
  gateway regression cover the disposable configurations.

Gate 5 change SHA: `6f5ff949139a45f853d13beffdd4e8c4091c8ad3`.
[CI run 46232408445](https://github.com/mdelphia85/CloudForge/actions/runs/46232408445)
passed all five jobs. The
[container smoke job](https://github.com/mdelphia85/CloudForge/actions/runs/46232408445/job/141250913200)
completed the deployment and response-header assertions.

### Gate 6 — Multi-tenant isolation

- **FAILED, then corrected.** The new two-tenant equipment-history regression
  initially reported 7 passed and 1 failed. An equipment audit response
  returned a synthetic event from a different organization when the event
  referenced the same asset identifier. Equipment history now filters on
  organization as well as asset ID. Migration
  `022_tenant_audit_visibility.sql` adds FORCE RLS for audit reads, confines
  them to the transaction's active organization, and permits event
  insertion for authentication and control-plane workflows. Login failure
  counters and their anonymous audit events still write atomically; the
  counter query returns only the counter state.
- **VERIFIED PASS (focused PostgreSQL integration).**
  `npm run test:integration -- tests/integration/commercial-two-tenant-e2e.test.ts tests/integration/row-level-security.test.ts tests/integration/cross-organization-core.test.ts tests/integration/customer-suspension.test.ts tests/integration/organization-session.test.ts`
  passed 22 tests after the application fix. It used two signed test
  organizations and a real restricted PostgreSQL login. Twenty concurrent
  alternating inventory reads and one aborted duplicate write retained the
  correct organization context; unscoped inventory queries returned no
  rows. The follow-up migration and auth regression passed 44 tests across
  the commercial two-tenant, row-security, activation, MFA, and auth files.
  The final scanner-enabled integration regression passed 183 tests with
  zero failures or skips. It confirmed that an unscoped application login
  could append an anonymous sign-in failure while unscoped audit reads
  returned no rows. Lint, typecheck, and 52 unit tests completed.
- **NOT EXECUTED.** The restricted role requires separate verification
  against the actual production-equivalent pooler, complete tenant-scoped
  background workloads, and all operational modules together. Authentication,
  control-plane identity and gateway bootstrap tables deliberately support
  authorized unscoped access. Review their table grants and all boundary
  paths in the independent security assessment.

Gate 6 change SHA: `265b8f5382b2096f9cd896e24e59217c1660ddd9`.
[CI run 46233066583](https://github.com/mdelphia85/CloudForge/actions/runs/46233066583)
passed all five jobs, including
[183 PostgreSQL tests](https://github.com/mdelphia85/CloudForge/actions/runs/46233066583/job/141252971511)
against PostgreSQL 18 and the updated container install and encrypted restore
smoke tests.

### Gate 7 — Module functionality

- **VERIFIED PASS (browser navigation and automated API regression).**
  The candidate source contains 77 API route files and seven page entry
  points. The inventory workspace previously showed disabled controls for
  future capabilities and lacked direct sidebar links for implemented
  purchasing/planning and equipment/maintenance pages. The sidebar now uses
  active links to those modules and the shared Operations workspace. Managed
  Chrome signed in as a synthetic administrator, followed all three links,
  and opened the engineering library, production, purchasing, and field
  service tabs. Headless Chromium aborted at startup because its setuid
  sandbox helper was misconfigured. Managed Chrome supplied the UI evidence.
  The production standalone build completed with
  `NEXT_TELEMETRY_DISABLED=1 npm run build -- --webpack`.
- **VERIFIED PASS (applicable existing tests).** The complete scanner-enabled
  PostgreSQL suite passed 183 tests and the application unit suite passed 52.
  `inventory.test.ts`, `movements.test.ts`, and
  `inventory-auto-reorder.test.ts` exercise stock and replenishment.
  `phase2.test.ts` and `phase3-workflows.test.ts` exercise projects, BOM,
  engineering changes, production, purchase orders and field service.
  `engineering-direct-uploads.test.ts` covers PLC, HMI and both schematic
  categories and their revision lifecycle. `phase4-workflows.test.ts`
  exercises asset, maintenance, telemetry, work-order and reliability
  reporting behavior. Phase 5 tests exercise alarms, gateways and field
  program regression. Organization, invitation, role, licensing and MFA
  suites cover administration APIs. Lint and typecheck completed.
- **NOT EXECUTED.** Exhaustive browser CRUD, validation, role, navigation
  and error states across all pages, and role-by-module product acceptance.
  The active source includes SOP documents and maintenance checklists. It
  has no standalone SOP builder, remote diagnostics controller, or
  production predictive AI implementation.

Gate 7 change SHA: `285d04f62b59966490516a6ce9bf4fb82212fdea`.
[CI run 46233692572](https://github.com/mdelphia85/CloudForge/actions/runs/46233692572)
passed all five jobs, with 183 integration, 52 application unit and six
gateway tests passing.

### Gate 8 — Cross-module integration

- **FAILED, then corrected.** The original Phase 3 workflow returned HTTP 200
  for a receipt replay submitted against a different purchase order URL.
  The first regression on `tests/integration/phase3-workflows.test.ts` passed
  five cases and failed this assertion. Purchase receipt replay now requires
  the original order as well as the line and the receipt details.
- **VERIFIED PASS (transaction rollback assertion in the pre-fix run).**
  Injected a PostgreSQL constraint failure at the purchase audit write,
  after the receipt path had attempted stock, movement, receipt, order and
  project cost updates. PostgreSQL retained the original balance and order
  state, with no movement, receipt or cost entry committed. After removing
  the disposable fixture constraint, the same operation and valid replay
  succeeded.
- **VERIFIED PASS (focused retest).** With real ClamAV enabled and the
  disposable PostgreSQL test URL,
  `npm run test:integration -- tests/integration/phase3-workflows.test.ts tests/integration/phase4-workflows.test.ts tests/integration/engineering-direct-uploads.test.ts tests/integration/inventory-auto-reorder.test.ts tests/integration/phase5-opcua-e2e.test.ts tests/integration/phase5-alarms.test.ts tests/integration/commercial-two-tenant-e2e.test.ts`
  passed 38 tests with zero failures or skips. Workflows covered
  project-to-BOM and production material use, purchasing and receiving,
  inventory reorder, equipment maintenance and work orders, authorized
  engineering revisions and field-service downloads, and durable simulated
  OPC UA telemetry through alarms.
- **VERIFIED PASS (complete local regression).** The scanner-enabled
  integration suite passed 183 tests and the unit and gateway suites passed
  52 and six tests respectively, with zero failures or skips. Lint and
  TypeScript checks completed.
- **NOT EXECUTED.** A pilot operator's end-to-end acceptance across
  physical PLC/HMI equipment, field deployment, and the customer's
  purchasing and maintenance procedures remains open.

Gate 8 change SHA: `a415ad07b77bd8fcce48c68d217e7211e35fddf6`.
[CI run 46234428190](https://github.com/mdelphia85/CloudForge/actions/runs/46234428190)
passed all five jobs. The
[PostgreSQL job](https://github.com/mdelphia85/CloudForge/actions/runs/46234428190/job/141257208372)
reported 183 passed, including the complete Phase 3 workflow file.

### Gate 9 — Performance and concurrent users

**VERIFIED PASS (bounded disposable run).** On SHA
`a415ad07b77bd8fcce48c68d217e7211e35fddf6`, built with
`NEXT_TELEMETRY_DISABLED=1 npm run build -- --webpack` and ran
`NODE_EXTRA_CA_CERTS=/tmp/cloudforge-stage-tls.crt node /tmp/cloudforge-perf.mjs`.
The local environment had two CPU cores and 8 GiB of memory available to
the cgroup. Two Node 24.22.3 standalone processes shared a disposable
PostgreSQL 19 prerelease server through a TLS proxy. Each app pool was
limited to three connections and six were observed. Reads and writes used
one licensed organization, a real ClamAV scanner, and synthetic inventory.

| Workload | Requests | Concurrent | Requests/s | p50 ms | p95 ms | p99 ms | Errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Baseline inventory read | 100 | 1 | 29.55 | 27.23 | 66.63 | 71.30 | 0 |
| Load read | 400 | 8 | 75.63 | 101.87 | 188.56 | 213.82 | 0 |
| Concurrent read | 1,000 | 32 | 99.93 | 305.37 | 587.65 | 651.00 | 0 |
| Stress read | 1,200 | 64 | 116.78 | 538.02 | 1,077.72 | 1,206.34 | 0 |
| Post-stress read | 100 | 4 | 92.31 | 38.39 | 70.75 | 81.84 | 0 |
| Inventory receipt | 128 | 16 | 61.21 | 258.13 | 363.47 | 416.22 | 0 |
| Production material issue | 100 | 16 | 44.70 | 339.18 | 463.67 | 476.85 | 0 |

All 3,028 measured requests returned expected responses. App processes used
up to 55.7% of one CPU core on average during a wave and reached a combined
sampled RSS of 524.1 MiB before the file transfer. PostgreSQL reported
12,219 commits, zero rollbacks, zero deadlocks, 979 inserted rows and zero
temporary bytes during the measurement window. Final stock was 158 units.
A clean 50 MiB engineering upload took 7,019 ms and download took 4,926 ms.
Transfer length and SHA-256 matched.

**NOT EXECUTED.** Sustained multi-tenant HTTP load, induced saturation with
failure recovery, and production-scale data volumes remain open. Gate 6
verified concurrent two-tenant isolation with the restricted role.
Performance acceptance requires owner-approved latency, error, workload,
and recovery objectives for the intended environment.

### Gate 10 — Security and vulnerability review

- **FAILED, then corrected.** Full dependency audit found seven moderate
  development-tool findings rooted in minimatch (GHSA-g3hv-75wg-m249).
  `npm audit fix --package-lock-only --ignore-scripts` updated the ESLint
  toolchain and resolved minimatch to 11.0.9. A clean install and the
  subsequent full application audit reported zero findings. The gateway
  full audit and the application production-only audit also reported zero.
- **VERIFIED PASS (defensive integration).** The 91-case authentication,
  MFA, role, origin, tenant and row-security, engineering upload, audit,
  and gateway regression completed against disposable PostgreSQL and real
  ClamAV. The local TLS check also verified secure cookies and the common
  response headers. This evidence covers the exercised input and access
  boundaries. Independent security testing and a comprehensive dynamic
  scan remain open.
- **VERIFIED PASS (review of secret scanner alerts).** Gitleaks 8.30.1 with
  redaction scanned 291 reachable commits and flagged four lines. Reviewed
  each against the corresponding source and identified SQL lists of
  migration filenames. The clean source archive scan flagged one line of
  the same kind. No credential was found in either scan.
- Semgrep with the JavaScript and TypeScript community rules flagged the
  implicit GCM tag length at the crypto API call. A length check was already
  present. Encryption and decryption now explicitly require a 16-byte tag.
  The rerun applied 74 rules to 134 files and reported zero findings.
- CI pins checkout and setup-node to the previously tested commit IDs and
  verifies the Trivy release archive by SHA-256 before scanning the actual
  on-premises app, PostgreSQL and ClamAV images. The local Trivy vulnerability
  database download ran out of disk space. The image scan is routed to CI.
- **BLOCKED — HUMAN ACCEPTANCE.** Independent penetration testing, formal
  review of key custody and supply-chain controls, and review of the
  customer's OT/IT boundary remain open.
- **FAILED (initial image findings).** The verified Trivy run on
  `1c0fa1de4088e6fe9b1abccdd24a02ca01553813` reported six high findings
  in the app image's Node.js inventory. The PostgreSQL image reported
  74 high and one critical Debian finding, plus 25 high and one critical
  Go findings. ClamAV reported zero. The app runtime stage now copies only
  the Node executable from the Node build image, keeping package managers
  in build stages, and is subject to the same container scan and smoke tests.
  PostgreSQL image findings remain open. The planned database image must
  receive a targeted remediation and compatibility review.
  [CI run 46281679604](https://github.com/mdelphia85/CloudForge/actions/runs/46281679604)
- **VERIFIED PASS (app image remediation).** Rebuilt candidate
  `cdc92884bd2db1298e14c101a6ca8c0f9ab96d2d` reported zero high or critical
  app image findings. Four low and seven medium Alpine findings remain.
  PostgreSQL had the same findings as the previous scan, including
  CVE-2026-6653 in Debian libxml2 and CVE-2025-68121 in a Go binary. The
  executed PostgreSQL image scan remains a release blocker. All five CI
  jobs passed, including 183 integrations and the image-scan execution.
  [CI run 46282071233](https://github.com/mdelphia85/CloudForge/actions/runs/46282071233)

### Gate 11 — Monitoring, alerts, and disaster recovery

- **FAILED, then corrected.** A real local PostgreSQL stop sent an idle
  connection error to the Next.js unhandled-exception logger, which dumped
  driver state. The pool now handles the idle error and records a bounded
  log message. An on-premises smoke test stops and restarts PostgreSQL
  and checks liveness, readiness failure and recovery.
  The local standalone retest observed HTTP 200 for liveness and 503 for
  readiness while PostgreSQL was stopped, a single bounded idle-error
  message, and HTTP 200 readiness after startup. The full local regression
  passed 183 integration, 52 unit and six gateway tests. The build
  completed TypeScript and production compilation with Webpack.
- New encrypted backups publish a SHA-256 sidecar. Restoration checks it
  before creating a database. The workflow now runs a corruption test
  and verifies the corrupted archive leaves no restore database. Backup
  streams remain authenticated by age, including older archives.
- **FAILED (initial CI probe), then corrected.** The encrypted-backup
  checksum and corruption test passed in
  [run 46282807403](https://github.com/mdelphia85/CloudForge/actions/runs/46282807403).
  The three-second HTTP probe canceled requests before the five-second
  PostgreSQL connection timeout on the isolated Docker network. The
  repaired probe allows eight seconds and still requires HTTP 503 from
  the application during the outage.
- The fresh offline test restores a backup into a separate database,
  launches a second application container against that database, then
  verifies authenticator login, administrator membership, installed
  license and inventory. It reports an elapsed test recovery time and the
  observed age of the newest recovered fixture when backup began.
- **BLOCKED — HUMAN ACCEPTANCE.** Run a separate-site drill with
  customer-held keys and approve service recovery objectives. Configure
  recipients, alert delivery and escalation for license expiry, scanner,
  application, database and backup failures, and verify access to
  customer-isolated error reporting in the intended monitoring service.

**VERIFIED PASS (CI recovery fixture).** On
`58ecc0e447461cf030b0b5bf353c95bfb35a9bec`, the on-premises job verified
encrypted archive checksum rejection and original engineering bytes,
readiness and liveness through an actual database outage, and TOTP login
against a restored database in a second application container. The restore
to authenticated smoke completion took 3,522 ms. The newest tracked stock
fixture was 23,546 ms old when its backup began. These measurements describe
the synthetic fixture and local runner. The recovered system retained
administrator membership, the active license and inventory.
[CI run 46283512862](https://github.com/mdelphia85/CloudForge/actions/runs/46283512862)
[Container job](https://github.com/mdelphia85/CloudForge/actions/runs/46283512862/job/141410807935)

### Gate 12 — Upgrade and rollback

- **VERIFIED PASS (candidate-schema rehearsal).** Ran
  `TEST_DATABASE_URL=postgresql://cloudforge_test@127.0.0.1:55432/cloudforge_test npm run test:integration -- tests/integration/candidate-upgrade-rollback.test.ts`.
  The focused test passed on the loopback disposable PostgreSQL server.
  It initializes the candidate schema through migration 021, seeds an
  enrolled administrator, signed license, inventory and a binary
  engineering revision, and snapshots that database. When the trial
  migration encounters a deliberate SQL error, it rolls back its DDL
  and leaves no migration record. The real migration then applies FORCE
  RLS to audit reads. The application verifies TOTP, membership,
  the active signed license, inventory and exact engineering bytes both
  after the migration and against the selected pre-upgrade snapshot. The
  restricted database role sees inventory only in the correct organization
  context on both database versions. The PostgreSQL 18 CI job passed the
  same rehearsal and all 184 integration tests.
  [Upgrade regression job](https://github.com/mdelphia85/CloudForge/actions/runs/46284478894/job/141413867293)
- **BLOCKED — HUMAN ACCEPTANCE.** GitHub release and tag listings returned
  no previous supported release. The release owner must identify the exact
  supported SHA or image digest. The schema rehearsal uses the current
  application against synthetic data. Installing and reverting the
  previous supported application binary, and validating tenant isolation
  across that specific release transition, remain open.

### Final local regression

`npm run lint`, `npm run typecheck`, `npm test`, and
`XDG_CONFIG_HOME=/tmp/cloudforge-opc-config npm test --prefix gateway`
completed. The scanner-enabled full integration command
`XDG_CONFIG_HOME=/tmp/cloudforge-opc-config CLOUDFORGE_CI_REAL_SCANNER=true TEST_DATABASE_URL=postgresql://cloudforge_test@127.0.0.1:55432/cloudforge_test npm run test:integration`
returned 184 passed. The 52 application unit and six gateway tests also
passed. Across these suites, 242 ran with zero failures or skips. Both
full npm audits and the last 74-rule Semgrep scan reported zero findings.
The bounded workload was repeated with
`NODE_EXTRA_CA_CERTS=/tmp/cloudforge-stage-tls.crt node /tmp/cloudforge-final-perf.mjs`
against the same application runtime used by this candidate. All 3,028
requests returned the expected status. The 64-concurrent read wave measured
188.95 requests/s with p50 346.05 ms, p95 503.54 ms, and p99 555.99 ms.
Peak sampled app RSS was 526.4 MiB and the highest per-wave average CPU use
was 96.2% of one core. PostgreSQL observed 12,080 commits, one rollback and
zero deadlocks. The 50 MiB upload and download took 2,381 ms and 1,591 ms,
respectively, with matching SHA-256. These are disposable-lab observations.
The [candidate CI history](https://github.com/mdelphia85/CloudForge/actions?query=branch%3Afeature%2Fcommercial-release-candidate)
records the exact SHA for each production build, PostgreSQL regression,
container smoke and Trivy scan. The overall release decision remains NO-GO.
The earlier GitHub PR check used a synthetic merge commit. The candidate
`57a66638edf6edff33840eb4ad854436166a975c` and synthetic merge commit
`bee5eab9a0e13fb648b6fd2b09eee2577c487172` had the same source tree
`4adbca735d9ab24cbee5a19e2f81d8b3a3d47951`. Each workflow job now checks
out and verifies the PR head SHA directly.
[CI run 46284478894](https://github.com/mdelphia85/CloudForge/actions/runs/46284478894)

## PostgreSQL image remediation follow-up

The baseline was `02b6fa80def45189570ac04e91c78389292ca988`.
The image scan reported 74 high and one critical Debian finding and 25 high
and one critical finding in the Go runtime bundled into `gosu`.
[Per-package findings and installed and fixed versions](postgresql-image-findings.md)

[CI run 46288761302](https://github.com/mdelphia85/CloudForge/actions/runs/46288761302)
completed against `cb7e0b102c9a7667299eeee30b2b6566422aa09c`. The stock
PostgreSQL 18.7 Alpine 3.24 image reported 7 high findings in libxml2
2.13.9-r2 and 25 high and one critical in bundled gosu. The application
image reported zero high or critical findings. The real PostgreSQL 18
logical transfer Alpine → Debian → Alpine preserved 22 migrations, a
membership, inventory, an engineering file checksum, extension count and
forced audit RLS. [Execution log](https://github.com/mdelphia85/CloudForge/actions/runs/46288761302/job/141427314094)

The candidate adds a PostgreSQL image recipe based on that same pinned
official image. It installs Alpine's packaged libxml2 2.13.9-r5 and
su-exec 0.3-r0 and replaces the bundled Go helper used by the entrypoint
for its PostgreSQL user switch. CI builds this recipe and exercises
bootstrap, restore, offline import and restart against that build.
The Compose default stays on the digest-pinned Debian distribution for
existing-volume compatibility. The substitute image can be selected via
`CLOUDFORGE_POSTGRES_IMAGE`. Use a fresh volume and verified logical
restore for a distribution change, and test the site's collations,
extensions and application behavior before cutover.

For a connected packaging host, build using
`docker build -f deploy/onprem/postgres.Dockerfile -t cloudforge-postgres:18.7-alpine3.24-offline deploy/onprem`.
Include that tag in the `docker image save` archive, record the image ID
and archive SHA-256, verify both at import, then set
`CLOUDFORGE_POSTGRES_IMAGE=cloudforge-postgres:18.7-alpine3.24-offline`
and launch with `--no-build --pull never`. The local Docker daemon ran
out of storage extracting the database image, so image execution and
scanning use GitHub-hosted CI.

The synthetic upgrade regression reproduced readiness HTTP 200 after a
failed migration. Readiness now requires all 22 shipped migrations in
both tenant modes. The regression requires HTTP 503 after the simulated
migration failure and snapshot rollback, and HTTP 200 after successful
migration. The full local integration run passed all 184 tests with real
ClamAV and a disposable PostgreSQL fixture. The previous supported
CloudForge version remains unconfirmed. The release owner must supply the
supported release's exact Git SHA or application image digest, deployment
configuration and matching migration history for a valid binary rehearsal.

The first patched-image run completed four of five jobs. PostgreSQL
bootstrap, restricted DB-role checks and the first restore passed. The
concurrency probe failed all 256 assertions because the fixture inserted
an inventory item without a stock row, and the API lists stock by location.
The fixture now includes the stock row. The integration job also switched
from the stock image to building the same patched recipe as the on-premises
job, so the complete suite exercises the proposed database runtime.
[First patched-image run](https://github.com/mdelphia85/CloudForge/actions/runs/46289189660)

The next run passed all five jobs and all 242 tests on the patched image.
The on-premises fixture completed 256 inventory reads at concurrency 64,
with zero errors, 237.34 requests/s, p50 224.06 ms, p95 462.45 ms and
p99 510.09 ms. The logical distribution transfer and encrypted and offline
restore checks passed. Authenticated restore took 4,401 ms, with a
23,313 ms age for the newest tracked fixture at backup start.
Trivy recorded zero high and zero critical application or Alpine package
findings. It still found the original gosu in the database image's lower
layers (25 high and one critical). That scan did not close the database
security finding. The revised recipe ships only the patched filesystem to
exclude the old binary from the distributed layers, preserves the upstream
runtime settings, and makes a high or critical finding fail the CI job.
[CI run on `31f3fe76352709b27c14aa47e86419db10329a1e`](https://github.com/mdelphia85/CloudForge/actions/runs/46289515461)
[Container evidence](https://github.com/mdelphia85/CloudForge/actions/runs/46289515461/job/141429671466)

A second upgrade regression reproduced raw PostgreSQL exception details in
readiness logs when migration history was inaccessible. The handler now
logs a fixed event. The focused retest and full 184-test local integration
run passed with real ClamAV and disposable PostgreSQL. Local Node failed
three gateway worker processes at a native assertion. The unmodified
gateway suite then passed six tests on the standard Node 24 distribution,
and the hosted CI also passed it. Full npm audits of the main app and
gateway reported zero vulnerabilities. Semgrep reported zero findings.
The five redacted secret-scan alerts were migration filenames and a
synthetic test hash, confirmed in source.

### Verified PostgreSQL remediation build

Engineering SHA `18dcb83e980ff166332b7f1766e2fb7dfa087499` passed all five
jobs against the exact SHA. The evidence-only follow-up is validated by
the branch's current PR checks. [Engineering CI run](https://github.com/mdelphia85/CloudForge/actions/runs/46342421457)
[Current candidate SHA and checks](https://github.com/mdelphia85/CloudForge/pull/24/checks)

| Job | Result |
| --- | --- |
| [Lint, TypeScript, unit and gateway](https://github.com/mdelphia85/CloudForge/actions/runs/46342421457/job/141596923227) | Passed. 52 application unit and 6 gateway tests. Existing navigation lint warning. |
| [PostgreSQL integration](https://github.com/mdelphia85/CloudForge/actions/runs/46342421457/job/141596923630) | Passed. 184 tests with patched PostgreSQL 18.7 and real ClamAV. |
| [Production build](https://github.com/mdelphia85/CloudForge/actions/runs/46342421457/job/141596923680) | Passed. |
| [Production dependency audit](https://github.com/mdelphia85/CloudForge/actions/runs/46342421457/job/141596923523) | Passed. Zero application and gateway findings. |
| [On-premises stack and Trivy](https://github.com/mdelphia85/CloudForge/actions/runs/46342421457/job/141596923649) | Passed. Restricted roles, logical distribution transfer, encrypted backup, corrupt archive rejection, fresh offline startup and offline license persistence. |

Total framework counts were **242 passed, 0 failed, 0 skipped**. The
container job separately exercised the on-premises smoke checks.

| Scanned image | CI image digest | Low | Medium | High | Critical |
| --- | --- | ---: | ---: | ---: | ---: |
| Application | `sha256:6cd7f863377cbb164b4017885de8830c98f8d9ab9413e16a71b18baea4265bdd` | 4 | 7 | 0 | 0 |
| PostgreSQL 18.7, Alpine 3.24, patched | `sha256:797d4a9edf43ede0ad5c78f8f2325e297dd1b8b252e92816802a0ffafb40d6c2` | 4 | 6 | 0 | 0 |
| ClamAV | `sha256:cc5dfc094ba3afcec914ce00a860e9263d24ac6625131fc69c943cdd2bae5f56` | 0 | 0 | 0 | 0 |

Trivy 0.76.2 scanned all packages with the default vulnerability sources.
The image test confirmed the absence of the old Go helper, correct
privilege transition and the expected PostgreSQL and patched packages.
The default Debian profile retains the legacy risk. Selecting the
validated profile and rehearsing a logical restore with site-specific
data, collations and extensions remain release requirements.

On the GitHub-hosted on-premises fixture, the final engineering build
completed 256 reads at concurrency 64 with zero errors, 338.50 requests/s,
p50 158.94 ms, p95 342.22 ms and p99 406.47 ms. Simulated disconnected
restore to authenticated access took 3,187 ms. The newest tracked fixture
was 18,875 ms old at backup start. These are bounded test measurements
and establish no production SLA, capacity or recovery target.

### Gate closure review

| Gate | Technical evidence and state | Remaining evidence and owner |
| --- | --- | --- |
| 1. Offline licensing | Verified in automated isolation, including grace enforcement and offline renewal. | Customer IT and licensing owner must witness physically disconnected activation, renewal and key custody. |
| 2. Antivirus | Verified actual ClamAV, real signatures, fail-closed behavior and offline update in CI. | Customer IT must validate its approved vendor archive corpus and signature transfer procedure. |
| 3. Air-gapped installation | Verified simulated isolated installation using preloaded images and a disposable database. | Site IT must verify physical disconnection, installation media integrity and absence of outbound traffic. |
| 4. Account and MFA recovery | Verified automated account and recovery controls. | Identity and security owners must approve identity verification and exercise lost or compromised signing and encryption keys. |
| 5. Cloud staging | Partially verified with disposable production builds, reverse proxy and health checks. | Release owner must identify authorized staging with final TLS, load balancer, pooling, jobs and monitoring. |
| 6. Tenant isolation | Verified automated two-tenant lifecycle, role and RLS protections. | Platform owner must verify the planned connection pool, load balancer and authentication configuration in shared staging. |
| 7. Modules | Partially verified with API regression and browser navigation. | QA and product owners must finish the role-by-module browser matrix and sign off the shipped scope. |
| 8. Integrated workflows | Verified automated purchasing, production, engineering, maintenance, field operations and telemetry workflows. | Pilot operators must validate real equipment, field activities and purchasing and maintenance procedures. |
| 9. Performance | Measured on synthetic single-host and CI fixtures. | Release owner must approve workload, thresholds, environment and production-equivalent capacity tests. |
| 10. Security | Automated dependency, code and image scans and defensive tests executed. Database profile selection remains open. | Security owner must approve a verified database image, obtain an independent review and validate key custody and OT segmentation. |
| 11. Monitoring and recovery | Verified simulated outages, backup integrity and recovery of authenticated access and fixture data. | Operations owner must verify alert delivery and retention, approve RTO/RPO and conduct a separate-site drill with customer-held keys. |
| 12. Upgrade and rollback | Verified schema-failure handling and snapshot recovery using the current binary. | Release owner must supply an earlier supported application SHA or digest and its deployment artifact for a binary rehearsal. |

## Secure-default and first-release acceptance follow-up

The prior verified SHA is `fbee83529accbdaf193eb28054bd083417ae7545`.
On-premises Compose now builds the patched Alpine recipe as the sole database
image. It uses the same local tag for connected builds and preloaded offline
archives. A storage marker written during initialization rejects unmarked
clusters before startup. Keep existing data directories intact and rehearse
logical restoration into a separately initialized volume. The candidate
does not ship a Debian fallback. The isolated Debian fixture remains solely
for logical-transfer regression. The last Debian scan did not report a
supported fixed version for its critical libxml2 finding.
[Previous baseline](https://github.com/mdelphia85/CloudForge/actions/runs/46342851457)

The first secure-default CI run proved that the storage guard rejected an
unmarked cluster, then failed because Compose was asked to build the web
service, which consumes the migration service's image without a build stanza.
The workflow now builds the migration service explicitly.
[First secure-default run](https://github.com/mdelphia85/CloudForge/actions/runs/46348141678)

The browser test passed administrator and operator navigation on its first
run and exposed missing mobile navigation before the viewer checks. The
inventory sidebar is now rendered as a two-column mobile navigation grid.
[First browser run](https://github.com/mdelphia85/CloudForge/actions/runs/46348444326/job/141616172316)

| Surface | Administrator | Operator | Viewer | Coverage boundary |
| --- | --- | --- | --- | --- |
| Authentication and inventory | Sign-in and write control | Sign-in, required-field validation, item creation and refresh | Sign-in, persisted item at mobile viewport, disabled write path and denied API write | MFA paths remain covered by separate offline and integration tests. |
| Accounts and organization | Create fixture users and list accounts | Account controls absent and API list denied | Account controls absent and API list denied | Membership changes, tenant switching, and recovery still need browser automation. |
| Projects, tasks, equipment, BOM, engineering documents and PLC/HMI library | Tab renders and create control visible | Same | Tab renders and create control absent | Domain CRUD, approvals, and downloads have separate API evidence. |
| Production, purchasing, and field service | Tab renders and create control visible | Same | Tab renders and create control absent | Full browser workflow and editing behavior remain open. |
| Equipment, maintenance, reports and monitoring | Dedicated workspace renders | Same | Same | Detailed role, persistence, and telemetry browser matrix remains open. |
| Licensing, invitations, and MFA enrollment | Separate automated API and offline coverage | Separate automated API and offline coverage | Separate automated API and offline coverage | Dedicated browser tests remain open. |
| Standalone SOP Builder | Absent in this historical browser run | Absent in this historical browser run | Absent in this historical browser run | Issue #26 requires standalone SOP Builder for this release. See the later emergency qualification section. |

CI run 46348868031 on
`0f43541df783d5107d8b2282f8716a4b31cfd704` passed all five jobs and all
242 unit, integration, and gateway tests. Playwright passed administrator,
operator, and mobile viewer cases. Config rendering confirmed that a
legacy PostgreSQL image environment variable does not change the selected
image and the air-gap configuration publishes no application port.

Trivy found no vulnerabilities in the application
(`sha256:c4c61501249fee271391518e9bbf5e927232b9035fb1e4e71f155ab4d98f2849`),
PostgreSQL
(`sha256:892118d9df6d42d3d751678a27a4191dbfd8d89259e683cd66f19caa4ce7b9a5`),
or ClamAV
(`sha256:cc5dfc094ba3afcec914ce00a860e9263d24ac6625131fc69c943cdd2bae5f56`).
Independent security review remains required. Local dependency audits and
Semgrep reported zero findings. Five redacted secret-scan alerts were
reviewed and matched migration names or a synthetic fixture value.

The short mixed inventory test used hosted CI, one tenant and one
authenticated session shared by virtual clients. It sent 12,865 requests
in six four-second waves at concurrency 1, 10, 25, 50, 100, and 200.
There were zero unexpected failures and 647 expected duplicate
rejections. Exactly 647 receipts committed, with stock moving from 0 to
647. At concurrency 200 it measured 606.65 requests/s, p50 320.02 ms,
p95 385.63 ms and p99 501.95 ms. These were engineering smoke measurements.
The acceptance checks require no unexpected failures and exact stock
reconciliation. Sustained multi-tenant runs, broader mixed workloads,
capacity thresholds, and an approved commercial SLA remain open.

The isolated TLS fixture passed 48 authenticated reads across two
application instances and after stopping one instance. Measured stop and
first read wave took 229 ms. The disposable air-gap restore to authenticated
access took 3,687 ms, with the newest tracked fixture 19,032 ms old at
backup start. Backup corruption rejection, scanner outage, and database
outage readiness were verified. Production alert delivery and retries,
backup scheduling and retention, and a separate-site recovery with
customer-held keys remain open.
[Acceptance CI run](https://github.com/mdelphia85/CloudForge/actions/runs/46348868031)
[Container, browser and staging logs](https://github.com/mdelphia85/CloudForge/actions/runs/46348868031/job/141617508985)

A new two-tenant timed integration test produced HTTP 409 when both
organizations submitted an otherwise valid receipt with the same idempotency
key. The original uniqueness constraint was global. Migration 023 adds
uniqueness on `(organization_id, idempotency_key)`, and readiness requires
that migration. The focused retest passed 30 tests, including both tenants'
same-key writes, same-tenant duplicate rejection, exact balance reconciliation,
the existing movement regression, and the failed-upgrade test. The follow-up regression reproduced the collision on a purchase receipt.
Migration 024 scopes caller-supplied keys for purchasing, reservations,
production, field service, maintenance and equipment downtime to the owning
organization. Replay lookups also constrain the organization. Simulator and
gateway telemetry use keys generated with the asset or gateway identity.
The focused two-tenant purchasing and production test verified distinct
receipts and start events plus safe same-tenant replay. Phase 3, Phase 4
and upgrade regression also passed in that focused run.

The two-tenant route-handler workload is reproducible with
`CLOUDFORGE_TENANT_LOAD_SECONDS` set to the per-wave duration (1–600
seconds) and the guarded disposable integration database. It runs at
10, 25, and 50 concurrent clients under the restricted application DB role.
The default regression uses two seconds per wave. A 600-second per-wave
run is the 30-minute route-handler target. Production-equivalent HTTP
load, job cadence, and a longer soak remain separate checks.

A three-minute local retest on disposable PostgreSQL 19 prerelease exercised
the two organization fixture under the restricted app role. Three
60-second waves completed 49,062 requests with zero unexpected failures
and committed exactly 2,092 and 2,028 receipts in the two organizations.
The test uses in-process route handlers and two authenticated sessions.
A separate hosted CI fixture used patched PostgreSQL 18 and real HTTP.

| Concurrent clients | Requests | Requests/s | p50 ms | p95 ms | p99 ms | App RSS MiB at wave end |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | 18,239 | 303.88 | 29.70 | 60.37 | 81.05 | 203.92 |
| 25 | 18,344 | 305.45 | 74.59 | 133.64 | 187.68 | 203.62 |
| 50 | 12,479 | 207.53 | 213.62 | 458.52 | 683.48 | 225.98 |

In the hosted single-tenant load run, the app pool held 10 connections
with up to five sampled active. The TLS fixture completed its stop-and-first-read
wave in 233 ms. CI also exercised development binary rollback from
the traceable 21-migration baseline to the 22-migration candidate and back.
It restored authentication, MFA, license, inventory and engineering bytes
in 3,668 ms on that fixture. The candidate with migration 023 must rerun
the same procedure.
[Follow-up CI run](https://github.com/mdelphia85/CloudForge/actions/runs/46349451372)
[Resource, rollback and scan logs](https://github.com/mdelphia85/CloudForge/actions/runs/46349451372/job/141619351164)

Exact-sha CI first exposed two retest failures after migration 023 and
expanded browser coverage. The audit test's explicit migration list needed
023 and 024. The engineering project selector needed an explicit accessible
name for unambiguous Playwright and assistive-technology access. The air-gap
profile also now enforces MFA, licensing and malware scanning through
its internal ClamAV service by default. The release-candidate workflow
exercises those settings directly.
[Intermediate CI findings](https://github.com/mdelphia85/CloudForge/actions/runs/46350085111)

Run 46350492823 completed the PostgreSQL integration job. The browser
step failed while waiting for an unassigned field-service job to appear for
the viewer. The application's read policy only returns assigned jobs to
viewers. The revised test requires an assigned job to be visible and an
unassigned one to be absent. Additional tests for operator MFA enrollment,
one-use recovery, maintenance work order creation, scheduler deduplication,
and concurrent read recovery during a database restart await CI execution.
[Browser failure log](https://github.com/mdelphia85/CloudForge/actions/runs/46350492823/job/141622657460)

The next staging run completed scheduler deduplication across two
application instances. A PostgreSQL interruption affected all 24 in-flight
reads. Readiness returned 503, liveness remained 200, and all 24 recovery
reads succeeded after 2,670 ms. Browser execution later stopped on an exact
label selector for a required work-order field. The revised test locates
that field by its form name. [Staging and browser job](https://github.com/mdelphia85/CloudForge/actions/runs/46350984036/job/141624209337)

The restore workflow now authenticates an encrypted archive before it
allocates a recovery database. The new fault tests cover a wrong recovery
key, a truncated legacy archive without a checksum sidecar, and a failed
backup attempt during PostgreSQL downtime. The operator-facing HTTP error
format remains generic, and unexpected API exceptions and failed DB
rollbacks use bounded log messages. A red-to-green unit test demonstrated
that a controlled internal exception is excluded from the application log.

The Debian-to-Alpine restore test now checks actual locale and extension
metadata. It removes public connection permission on its disposable
recovered database, runs the real on-premises migrator, and checks the
restricted role both before and after tenant context is set. A local
red-to-green test reproduced the hard-coded grant on the wrong database.
The grant now targets the configured recovery database.

The migration runner takes its advisory lock before creating migration
history and logs the migration name plus SQLSTATE on SQL failure. The
new disposable interruption test terminates the migration connection
during a transaction. The staged DDL and history row are absent afterward.
Two concurrent retry processes then both exit successfully and exactly
one applies the migration. The focused interrupted-migration and
candidate rollback tests both passed locally.

Run 46351512291 on
`925309d` passed all five jobs and 245 framework tests (53 application
unit, 186 PostgreSQL integration, six gateway), with no failures or
skips. Hosted Playwright passed the administrator, operator and mobile
viewer paths, including cross-module record creation, field-service
assignment visibility, operator MFA and one-use recovery, and
administrator PLC approval and byte-exact download. Backup returned a
failure while PostgreSQL was stopped, published no artifact, and passed
its retry after recovery. A wrong key and a truncated legacy archive
both failed before creating a recovery database. The staging fixture
recovered 24 authenticated reads in 885 ms after database restart,
then generated the overdue maintenance occurrence exactly once.

The hosted development rehearsal upgraded from 21 to 24 migrations,
confirmed the authenticated candidate, restored the pre-upgrade database
in isolation, and authenticated on the earlier binary. It checked MFA,
licensing, inventory, audit retention, project data and engineering
bytes. Restore to authenticated completion was 4,732 ms, and the newest
tracked fixture was 23,162 ms old when backup started.

| Image in run 46351512291 | Digest | Trivy findings |
| --- | --- | --- |
| Application | `sha256:3852e75e8bd458578a99d419b267b29a33544a786439722952e2b64ac2e1397c` | 0 |
| PostgreSQL 18.7 Alpine | `sha256:1c051168b20ecc3bb663110284d5ceda00289daed1673cbee12dd482e47b9507` | 0 |
| ClamAV | `sha256:cc5dfc094ba3afcec914ce00a860e9263d24ac6625131fc69c943cdd2bae5f56` | 0 |

[Passing acceptance CI run](https://github.com/mdelphia85/CloudForge/actions/runs/46351512291)
[Browser, recovery, rollback and scan logs](https://github.com/mdelphia85/CloudForge/actions/runs/46351512291/job/141625900608)

The first-release rehearsal selects development commit
`6f5ff949139a45f853d13beffdd4e8c4091c8ad3`. Repository tags and release
listings supplied no supported commercial release. The development test
starts the earlier binary, creates synthetic data, snapshots its database,
runs candidate migrations and starts the candidate binary, then launches
the earlier binary against a separately restored pre-upgrade snapshot.
The earlier development image has 21 migrations. The candidate applies
migration 022 and verifies forced audit RLS. A separate integration rehearsal
exercises failed migration handling.
The release owner must confirm first-release status or identify the exact
previous supported artifact, configuration and migration history.

For the first commercial cutover, retain the previously authorized deployment
artifact and configuration, take a validated encrypted pre-cutover backup, and
verify the candidate on an isolated restored copy. If cutover fails, direct
traffic to the previous authorized binary only after restoring its compatible
database into a separate volume and verifying access, tenant isolation, audits
and file integrity. Review writes after the backup before any promotion.
Use the documented recovery procedure if no previous application release exists.

## Current acceptance disposition

Engineering SHA `ee8707b2143da437f066f61918ff587a67de1ad5` passed all
five hosted jobs with **246 passed, 0 failed, 0 skipped** across 53 app unit,
187 PostgreSQL integration, and six gateway tests. Additional browser and
container scenarios are logged separately. The exact branch head and final
checks are linked from the draft PR. [Verified engineering run](https://github.com/mdelphia85/CloudForge/actions/runs/46352347533)
[Current candidate checks](https://github.com/mdelphia85/CloudForge/pull/24/checks)

| Hosted verification | Evidence |
| --- | --- |
| Lint, typecheck, application unit and gateway | [Job log](https://github.com/mdelphia85/CloudForge/actions/runs/46352347533/job/141628508504) |
| PostgreSQL 18, migrations and real ClamAV integration tests | [Job log](https://github.com/mdelphia85/CloudForge/actions/runs/46352347533/job/141628508162) |
| Production standalone build | [Job log](https://github.com/mdelphia85/CloudForge/actions/runs/46352347533/job/141628508472) |
| App and gateway production dependency audits | [Job log](https://github.com/mdelphia85/CloudForge/actions/runs/46352347533/job/141628508465) |
| Secure default, browser roles, backups, staged outages, development rollback and image scans | [Job log](https://github.com/mdelphia85/CloudForge/actions/runs/46352347533/job/141628508402) |

The on-premises transfer checked 24 migrations, UTF-8, matching
`plpgsql:1.0`, the stock and engineering fixture, audit data, restored
constraints and tenant-scoped reads. The database reported the same
`en_US.utf8` label across both distributions, but the sample's default
order differed (Debian `a,e,é,Z`, Alpine `Z,a,e,é`). Explicit `C` ordering
matched. A site migrating existing data must accept or configure its
required collation behavior after a logical restore with its own sample
data. Test migrations 023 and 024 on representative table sizes to plan
the downtime for creating their new unique constraints.

The 200-client hosted inventory wave completed 3,000 requests at
718.60 requests/s, with p50 272.16 ms, p95 311.21 ms and p99 334.79 ms.
There were no unexpected failures. Across the six waves 729 receipts
committed, matching the final balance exactly. Docker samples reached
112.39% of one CPU and 318.3 MiB memory for the app, and 192.77% of one
CPU and 91.8 MiB for PostgreSQL. Separate TLS staging recovered all
24 reads after PostgreSQL restart in 782 ms. Authenticated snapshot
restore took 3,634 ms, with the newest tracked fixture 18,892 ms old
when backup began. These test values establish no production capacity
or commercial recovery objectives.

### Sustained two-tenant workload

Ran the disposable integration fixture introduced in `20d2e97` with
`CLOUDFORGE_TENANT_LOAD_SECONDS=600 npm run test:integration -- --silent=false tests/integration/commercial-two-tenant-e2e.test.ts`.
The local environment used two licensed organizations, two authenticated
sessions, the restricted database role and disposable PostgreSQL 19
prerelease. It exercised authenticated route handlers directly. The
workflow used receipt writes, inventory reads, and tenant-filtered operations
reports. Some independent local regression tests shared the machine during
the first wave. Hosted PostgreSQL 18 HTTP results are recorded separately above.

| Concurrent clients | Seconds | Requests | Requests/s | p50 ms | p95 ms | p99 ms | App RSS MiB at wave end |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | 600 | 153,703 | 256.12 | 33.02 | 80.25 | 113.05 | 247.51 |
| 25 | 600 | 168,684 | 281.10 | 78.51 | 160.19 | 246.21 | 255.94 |
| 50 | 600 | 175,440 | 292.28 | 146.14 | 303.96 | 447.29 | 268.48 |

**497,827 requests, zero unexpected errors.** Each tenant's final stock
matched its committed receipts (21,043 and 20,484). Same-tenant duplicate
keys were rejected and the other tenant's stock and project report rows
stayed isolated. The process used an average of 49.5%, 53.3%, and 54.2%
of one CPU core by wave. The nine-case fixture passed. These runs establish
the stated engineering checks. Approval of production-equivalent load,
higher sustained concurrency, workload breadth, and a longer soak remains
open.

Trivy reported zero findings across the application
(`sha256:7e8c3f0e1fdf332baee6480728a0871d7868f087ba93b7003b1fa9b073c226a1`),
the PostgreSQL image
(`sha256:be5a46e72f024d73dcb613a80acf7604f64c2fee57a5fb874dfafa72a534da8f`),
and ClamAV
(`sha256:cc5dfc094ba3afcec914ce00a860e9263d24ac6625131fc69c943cdd2bae5f56`).
Semgrep ran 74 JavaScript and TypeScript rules on 141 targets, including
application, gateway, deployment and migration code, and reported zero
findings. Full npm audits reported zero vulnerabilities. Five redacted
secret scanner alerts were traced to migration names or a synthetic
test value. Production and customer settings remain subject to independent
security review.

| Gate | Current engineering evidence and acceptance still needed |
| --- | --- |
| 1. Offline licensing | Automated activation, renewal and persistence passed. Site owner must witness physical disconnection and key custody. |
| 2. Offline antivirus | Real signature scanning, offline update and fail-closed behavior passed in isolation. Site owner must validate approved archives and signature transfer. |
| 3. Air-gapped installation | Secure default built and launched from preloaded images with empty volumes. Site owner must demonstrate installation and outbound isolation on physical infrastructure. |
| 4. Account and MFA recovery | Automated and browser recovery cases passed. Identity owner must approve identity proofing and complete lost-key exercises. |
| 5. Staging | TLS, two replicas, shared sessions, database pool sampling, maintenance deduplication and outage retry passed in a disposable fixture. Release owner must provide the intended infrastructure, scheduler, and operational defaults for acceptance. |
| 6. Tenant isolation | Restricted PostgreSQL roles, RLS, audit isolation and same-key transactions for separate tenants passed. Platform owner must verify managed pool and load-balancer settings. |
| 7. Modules | Core linked Playwright flows and role controls passed. QA still needs complete browser lifecycle and error-state coverage by role. Planned product capabilities remain outside the tests. |
| 8. Cross-module integration | Linked UI and API scenarios, transactional rollback and duplicate handling passed for the exercised workflows. Pilot operators must sign real operational workflows. |
| 9. Performance | 30-minute two-tenant route-handler run and 1–200-client hosted HTTP waves passed. Release owner must approve representative data volumes, sustained HTTP workload, saturation and longer-soak coverage, and thresholds for production-equivalent staging. |
| 10. Security | High, medium and low findings from the scoped image scans were remediated on the secure default and rescanned. Independent security, recovery-key custody, and OT/IT review remain required. |
| 11. Disaster recovery | Wrong-key, corrupted backup, interrupted backup, retry, outage and authenticated restore cases passed. Operations owner must verify alert delivery and retry, backup scheduling and retention, recovery objectives and a physical separate-site drill. |
| 12. Upgrade and rollback | Engineering binary rehearsal from 21 to 24 migrations and rollback to the earlier snapshot passed. An interrupted transaction and concurrent migration recovery also passed. Release owner must confirm first-release status or identify the formally supported previous release for rehearsal. |

**Technical production readiness remains NO-GO. Commercial release remains
NO-GO.** The pilot, legal terms and explicit production authorization remain
with the release owner.

## Mandatory human and environment acceptance

These items cannot be asserted merely from an automated repository test:

- [ ] Independent security penetration test of authentication, recovery,
  authorization, organization switching, SQL/RLS boundaries, app routes,
  file uploads/downloads, dependency/supply-chain vulnerabilities and CSRF
- [ ] External reviewer signs off all unauthenticated endpoints and Phase 1–5
  customer data access, including OPC UA gateways, alarms and telemetry
- [ ] Full staging test with **real ClamAV signatures**, a harmless EICAR
  test file, scanner downtime, offline signature update, 50 MB files and
  approved industrial vendor project archives
- [ ] Two-organization staging dry run under the same database connection
  pooling, session rules, load balancer and authentication configuration
  planned for production; test concurrent and aborted transactions
- [ ] Customer-safe recovery procedure for lost MFA device plus all recovery
  codes, lost password, lost AES secret, and compromised signing keys,
  with dual approval and immutable incident evidence
- [ ] Run actual encrypted `age` backup and **separate site recovery**
  using customer-held keys; measure RPO/RTO and verify signed licenses,
  restored MFA functionality and every engineering file checksum
- [ ] Review access-controlled off-site backup retention, daily backup
  alerts, periodic restore drills, key rotation and secure deletion
- [ ] Deployment image digest pinning, signed checksums/SBOM, vulnerability
  scanning and a tested rollback to a separately backed-up release
- [ ] Dedicated cloud, on-prem, and truly air-gapped installation tests;
  prove air-gap needs no online license server, cloud telemetry or
  unauthorized outbound calls; verify protected OT network boundaries
- [ ] Site-specific PLC/SCADA cybersecurity review, read-only telemetry
  default, network segmentation, MFA for remote support, separate approval
  for onsite programming/write actions, full activity logs
- [ ] Observability: health and security alerts, on-call owner, audit retention,
  license expiry notification, customer-isolated error reporting and
  reliable backup/restore alerting
- [ ] Usability acceptance with customer engineers: create project/equipment,
  upload a PLC program and HMI program, upload both schematic types, approve
  revision, field technician download, record installation; exercise
  inventory replenishment ON and OFF
- [ ] Sales/legal signoff: SaaS Terms, per-site commercial license,
  privacy policy, DPA (where applicable), confidentiality/security addendum,
  export/disaster-recovery clause, support SLA, pricing/renewal/refunds,
  data ownership and retention, incident notification and termination terms
- [ ] Customer acceptance tests signed by a pilot customer and commercial
  release owner, including rollback and export/recovery scenarios

## Explicit production authorization

1. Freeze and tag the fully reviewed code SHA; capture all test evidence.
2. Back up the currently running production installation independently and
   prove its restore path; never copy production data into an unsecured test.
3. Obtain written release-owner approval for the exact environment and
   requested activation. A general request to work toward commercial readiness
   **is not approval to merge, deploy, change production databases or remove
   the singleton organization guard**.
4. Only then run the controlled `scripts/activate-multiorg.mjs --audit`
   and review its findings, and separately authorize any `--apply` procedure.
5. Deploy with the exact tested security and licensing environment settings,
   live scanner, MFA encryption key and restricted database role; verify
   readiness stays closed when any required component is absent.
6. Run two-tenant and real customer smoke tests, monitor, and use a documented
   rollback/incident process if acceptance fails.

Until these checks are explicitly signed off: **NO MERGE, NO PRODUCTION
ACTIVATION, NO CUSTOMER LICENSING AS A FINISHED PRODUCT.**

### Production-mode performance verification

The baseline was `b2b49d2ef71c9a692b8cb853500d15147c6de22a`. Used
`npm run build -- --webpack` and the generated standalone server, Node
24.22.3, a loopback PostgreSQL 19.0 fixture, a restricted application
role, two synthetic licensed tenants, application pool size 10, database
max_connections 100, and a shared 2-CPU/8-GiB environment. The default
Turbopack build attempted to bind a worker port in the local sandbox and
failed with EPERM. Hosted CI tests the default build configuration.
No production service received load.

The baseline exercised authenticated inventory reads and receipts and
tenant-scoped operational reports in 1, 10, 25, 50, 100 and 200-client
waves. The 120-second, 50-client wave delivered 212.31 requests/s, 210 ms
p50, 378 ms p95 and 502 ms p99. The other waves ran for 8 seconds each.
The 33,250 measured requests had zero unexpected failures and both
tenant balances reconciled to 1,486 and 1,412 receipts.

On the same restricted PostgreSQL role and tenant scope, an alternating
five-run query profile with 15,002 stock rows returned identical records
before and after a window aggregate replaced the correlated stock-total
subquery. Median SQL execution moved from 154.274 ms to 53.688 ms.
The previous plan ran the aggregate 15,002 times and touched 120,299
shared buffer hits. The alternative used a window aggregate with 293
shared buffer hits. Explicit tenant filtering, tenant-partitioned totals,
decimal output and record ordering are preserved. A new two-bin test
checks totals and per-bin balances. All 55 focused integration tests
passed, including the 32 prior workflows and the two-tenant fixture.
Full performance qualification, sustained and endurance evidence and
broader production-like workload coverage remain separate requirements.

### Managed offline ClamAV recovery

The optional managed-signatures installation path validates an independently
approved ZIP digest, strict member allowlist, and per-file manifest before
asking a preloaded ClamAV scanner to validate the staged databases with
networking disabled. A successful validation publishes the active directory
with an atomic pointer change. Invalid archives and a pre-publication
interruption preserve the last approved generation. Local regression tests
exercise corrupt and incomplete inputs, invalid manifests, disallowed paths,
non-regular entries, scanner rejection and recovery from an interrupted
validation. Real ClamAV and persistence are covered by the dedicated hosted
on-premises job step. Physical transfer and site key custody remain subject
to customer acceptance. See [on-premises deployment](on-premises.md).

### PostgreSQL 18.7 higher-concurrency qualification

The unchanged runtime baseline was `d3431a66ea8ebe9b2cfc203fb104cd2082588960`.
A disposable PostgreSQL 18.7 GNU/Linux fixture used default C collation,
100 server connections, a 10-connection application pool, the production
Webpack standalone build, and two synthetic licensed tenants. The runs
covered inventory reads, receipts and operations overview, with identical
45-second windows at 100 and 200 clients in forward and reversed order.
The local fixture differs from hosted Alpine and live Railway deployments.

Instrumentation showed 10 connections in use, pending acquisitions and
checkout p95 up to 815 ms at 200 clients. Operations overview launched up
to eight independently scoped read transactions. A single tenant-scoped
transaction now reuses the verified scope and one checked-out connection
for its constituent reads. Existing licenses, role checks, explicit
tenant filters and results are preserved. A 45-test targeted regression
passed, including two-tenant overview, cross-organization, operational and
role boundaries.

At 100 clients p95 was 687/645 ms before and 625/596 ms after. At 200
clients p95 was 1,331/1,416 ms before and 1,149/1,309 ms after. All 44,223
baseline and 44,949 optimized requests completed with zero unexpected
errors and reconciled tenant totals. The 500 ms objective remains open
at these concurrency levels. The two-hour endurance scenario and
production-equivalent capacity remain unverified.

A separate 37-test run passed on PostgreSQL 18.7, covering invitations,
sessions, MFA, RLS, persisted operational workflows and interrupted
migration/snapshot recovery. Numeric precision and C versus ICU ordering
were checked in the same engine. Site-specific collation approval is
still required.

## Inventory response cache controls

Gate 6 remains partially verified. The inventory list returned tenant-scoped data
without an explicit HTTP cache directive. The two-tenant PostgreSQL regression
reproduced that missing header. Inventory GET now sets `private, no-store`, and
the shared API error formatter sets `no-store` for handled errors and unexpected
failures. The regression checks successful requests from both licensed test
organizations and an unsigned request returning 401. Existing cases check that
each organization receives its own inventory records.

Local PostgreSQL 18.7 verification used the repository's guarded test database
and ran `npm run test:integration -- tests/integration/commercial-two-tenant-e2e.test.ts tests/integration/inventory.test.ts tests/integration/auth.test.ts`.
All 46 tests passed after the fix. This verifies route-handler responses.
Production-equivalent reverse proxies and other tenant-sensitive routes still
require cache verification.

### Tenant route cache defaults and development dependency audit

The authenticated organization route wrapper now sets `private, no-store`
when the handler supplies no explicit `no-store` directive. Existing
`no-store` directives, including the engineering file-download policy, are
preserved. A unit test checks replacement of a public cache directive.
The two-tenant PostgreSQL tests check inventory and movement responses for two
licensed sessions and an unsigned request. This verifies application response
headers. Commercial reverse-proxy qualification remains open.

CI 46645166816 on `e9a716acab14ff00728c8cd4d89c6fd0e2cd7905` reported a
critical advisory during current-source dependency installation. A full audit
of that lockfile identified ESLint's development-only `cross-spawn@7.0.6`
([GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)).
This toolchain runs in CI and is installed in the container build stage.
The runner prunes development dependencies. The advisory concerns Windows
batch-file invocation, while the affected hosted jobs run on Linux. The
candidate now installs `cross-spawn@7.1.2`. A full lockfile audit returned zero
findings. CI now gates high and critical findings in this full graph as well
as separately checking production dependencies.

The `7 moderate, 1 critical` line in that run came from the immutable
development rollback fixture at `6f5ff949139a45f853d13beffdd4e8c4091c8ad3`.
The archived run recorded totals only. A fresh audit of that exact historical
lockfile returned 2 moderate and 15 critical package entries through two
root advisories and their dependents. The directly affected versions were
development-only `cross-spawn@7.0.6` and `minimatch@10.2.6`
([GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249)).
The current registry response cannot reconstruct the earlier advisory list.
The old lockfile still has known findings and is used only for the Linux
rollback rehearsal. It is separate from the remediated release candidate.

### Maintenance membership and account status

The maintenance assignee picker now uses the active organization's
membership role and returns the ID and display name without email.
Create and update operations validate an active account's membership
in the selected organization in the write transaction. The guarded
PostgreSQL 18.7 fixture verifies the picker for two licensed tenants,
plan creation, preservation of the persisted assignee after a denied
change, and plan deactivation. It also verifies scoped workspace
options and work center visibility after API creation.

Authentication status now sends `private, no-store` for signed-in
and signed-out requests. The logout regression verifies the directive
on both sides of persisted session deletion. Account password reset
remains absent. No repository-managed connected notification channel
or approved disconnected identity-proofing mechanism was found.

### Gate 4 password replacement

Migration 025 stores only SHA-256 recovery credential hashes, binds them
to the current account epoch and verified address, and adds a bounded
request budget. Account replacement and session revocation share a
transaction. MFA secrets, counters, and recovery codes remain intact.
The route returns one generic 202 response for unknown, ineligible,
unverified, throttled, and accepted identifiers. Delivery is deferred
until after the response.

The guarded PostgreSQL 18.7 integration command below exercised the
recovery routes, a real loopback HTTP delivery receiver, local approval,
account and MFA regressions, and the upgrade and rollback fixture.

    npm run test:integration -- tests/integration/password-recovery.test.ts tests/integration/auth.test.ts tests/integration/mfa-security.test.ts tests/integration/candidate-upgrade-rollback.test.ts

All 36 tests passed locally. The recovery test harness executes the
normal post-response callback explicitly. Browser checks cover the
request form, keyboard submission, and generic confirmation separately.

Deployment remains disabled by default. Provider choice, connected
address enrollment, site-specific identity proofing, and production
acceptance remain open. See [recovery operations](password-recovery.md).

The subsequent schema inventory regression included migration 025 and its
three new tables. A local Chromium run against guarded PostgreSQL 18.7
and a loopback HTTPS relay exercised recovery navigation, delivery,
password replacement, old-session invalidation, single-use rejection,
and sign-in with the replacement password. The raw procedure and log
are in the advanced qualification workspace. The application also
supports an opt-in Compose overlay for a trusted relay with a mounted
secret. It remains disabled in standard deployments.

The on-premises retention utility also passed isolated dry-run and apply
testing. It preserves the configured minimum number of checksummed pairs
and skips unrelated, incomplete, corrupt, and symbolic-link entries.
Site-specific scheduling and retention acceptance remain open.

### Standard candidate, endurance and operational follow-up

[Candidate CI 46798652281](https://github.com/mdelphia85/CloudForge/actions/runs/46798652281)
tested `ebcfe5f5d85d5b2cab68815b1d9ef8acdf731d2f`. All five standard jobs
passed. Job logs show 54 unit, 195 PostgreSQL, six gateway, six antivirus,
one backup retention and one scheduled backup test passing. Dependency and
three image scans reported zero findings. The isolated preloaded upgrade and
rollback rehearsal measured an authenticated 4.686-second restore. The
TLS failover fixture measured 895 ms from PostgreSQL restart to recovered
readiness and checked successful retry of a due maintenance job.

The same candidate passed the dedicated hosted endurance job on standard
Ubuntu with four vCPUs, 15,700 MiB RAM, Node 24.22.3, PostgreSQL 18.7 and
Next.js standalone. The procedure warmed inventory for 60 seconds, then
ran two measured one-hour windows with 50 clients across two independently
licensed tenants. A controlled application restart between windows recovered
in 595 ms and retained both synthetic sessions. The measured duration was
120.002 minutes and the workload served 3,401,715 requests at 472.45 requests
per second. Aggregate p50/p95/p99 were 105/147/158 ms. Unexpected errors were
zero, 1,920 expected authorization denials and 960 duplicate replays were
confirmed, and each tenant reconciled to 480 stock units, 480 movement records
and one scheduled work order.

Peak sampled application RSS was 395 MiB. PostgreSQL peaked at 10 application
connections and seven active connections. No sampled lock waiters appeared.
Application database size grew 2.16 MiB, cumulative WAL written grew 478.55
MiB, and the on-disk WAL directory grew 16 MiB. The worst sampled pool
acquisition p95 was 36 ms, with 77 peak queued acquisitions. The main workload
used rotating operational reads, paced inventory receipts and replay,
maintenance scheduling and authorization checks. Broader cross-module writes,
physical equipment, and production-equivalent capacity remain open. The
separate four-second inventory smoke recorded p95 of 263.15 ms at 100 clients
and 518.13 ms at 200 clients. Those short windows are fixture measurements.
[Endurance run](https://github.com/mdelphia85/CloudForge/actions/runs/46798647320)
· [Raw artifact](https://github.com/mdelphia85/CloudForge/actions/runs/46798647320/artifacts/15571783630).

Follow-up local qualification covers four release changes. First, readiness
requires all 25 shipped migration journal entries. Second, a standalone
production HTTP test verified the liveness and readiness cache directives,
including database outage. Third, a duplicate invitation returns 409 and
leaves the first invitation intact. Fourth, the loopback notification
fixture verifies failure-before-recovery delivery after a relay outage,
plus scheduled application of retention. The advanced qualification workspace
contains the failing and passing regressions. Exact follow-up CI and
production recipient and recovery policies remain open.

The offline licensing follow-up verifies the supported signed-file lifecycle
in a browser and its authorization and rollback behavior in PostgreSQL.
The interrupted audit write left the previous license active and inserted
no partial license. A retry installed the renewal and recorded one audit
event. Browser activation, duplicate submission, renewal and old-file
rejection all passed, including persisted state after page reload. Runner
CI verified app restart and licensed restore separately. Physical acceptance
and customer signing-key custody remain open.

Chromium also reproduced and verified the correction for selecting a SKU
stored in more than one inventory bin. The selected row now supplies the
location and bin to the movement form. The follow-up browser fixture
verified all four movements, reconciled all three bins to seven units,
confirmed a single Auto Reorder request through user controls and checked
viewer restrictions. Exact follow-up hosted checks remain open.

A purchasing browser regression now lets a receipt transaction commit,
intentionally drops only its HTTP response and retries the unchanged form.
The corrected frontend reuses the receipt key and verifies one persisted
receipt, stock movement and project cost. Supported purchase-order
cancellation is reachable in the UI and requires confirmation. The isolated
PostgreSQL regression also verified purchasing rollback and scoped vendor
and order authorization for two licensed tenants.

Commercial license enforcement now lets the operations workspaces load
modules independently. The overview response advertises only the active
tenant's verified module selection on its no-store response. Chromium and
PostgreSQL 18.7 showed a persisted Projects record in both workspaces while
the Engineering API still denied access. Renewing with only Projects
removed inventory tabs and their requests. An inventory-only renewal then
removed the Projects record from the browser while retaining it in the
database. A two-tenant integration test confirmed that each response
advertises only its own signed entitlements. These results use the local
follow-up build and a disposable database.

## Emergency qualification for issue #26

PLC Live Monitoring, SOP Builder and Remote Diagnostics are part of the
commercial release scope. The [workspaces and acceptance boundaries](emergency-industrial-workspaces.md)
and [product traceability](original-product-traceability.md) record what the
candidate supports and where qualification remains open. This section
supplements the previously tested gates.

| Gate | Emergency verification | Remaining acceptance |
| --- | --- | --- |
| 1. Offline licensing | Emergency SOP and diagnostics exercised in a restricted PostgreSQL fixture with independently signed licenses for two tenants. | Customer signing-key custody and site acceptance. |
| 2. Offline antivirus | SOP attachment route used the existing ClamAV protocol. The local scanner fixture rejected the harmless test file and accepted, persisted and downloaded a clean file. Hosted CI uses real ClamAV for the upload path. | Physical transfer and customer scanning policy acceptance. |
| 3. Air-gapped installation | Migrations 026 and 027 require local PostgreSQL. Manual SOP operation and diagnostics against local TLS require no external provider. | Exact candidate preloaded bundle rehearsal and physical air-gap qualification. |
| 4. Account and MFA recovery | A production standalone Chromium fixture enrolled and signed in two accounts using TOTP. Diagnostics denied accounts without MFA, then accepted authorized TOTP sessions. Existing recovery tests remain in the suite. | Full lifecycle, verified production recovery relay, and customer identity proofing. |
| 5. Commercial staging | A disposable TLS proxy successfully forwarded scoped requests to the private standalone application. PostgreSQL 18 hosted test, firewall topology, and customer configuration qualify separately. | Production-equivalent staging approval and topology qualification. |
| 6. Tenant isolation | Two signed tenants, a restricted role, cross-tenant SOP access and association denial, diagnostic opt-in denial, scoped snapshot reads and revocation. | Full cache, export, file, report, proxy and background-worker combinations. |
| 7. Module functionality | Browser established SOP creation, ordered edits, independent approval, publication and acknowledgement. Signed gateway tests mapped a custom tag and compared simulator provenance. Browser verified diagnostic opt-in, approval, scoped read and revocation. | Full role, operational lifecycle, disruption and reload combinations. |
| 8. Cross-module integration | SOP links persist with tenant-scoped foreign keys. Diagnostic snapshots use persisted equipment, timeline and licensed operational records. Existing linked workflows remain in the suite. | Full lifecycle coverage of all new associations and recovery paths. |
| 9. Performance | Existing exact-SHA endurance remains historical evidence. The updated candidate keeps the existing hosted inventory workload and adds browser/workflow regressions. | Representative emergency-module workload and sustained 200-client qualification. |
| 10. Security | MFA, independent approvers, tenant restrictions, version checks, scanner enforcement and scoped revocation exercised in isolated fixtures. | Exact-SHA container/security evidence, independent penetration testing, OT/IT review and physical acceptance. |
| 11. Monitoring and disaster recovery | Local backup retention and scheduled alert retry/delivery fixtures passed. The hosted restore adds SOP revision and attachment bytes, diagnostic revocation and audit, telemetry and gateway mapping to its assertions. | Candidate-specific restore evidence, production recipients, key custody, separate-site recovery and confirmed RPO/RTO. |
| 12. Upgrade and rollback | The full PostgreSQL regression applied migrations 026 and 027 in disposable databases. Existing application and rollback evidence stays scoped to its tested release. | Exact candidate hosted restore, site collation, production artifact compatibility and owner release baseline. |

The tested local runtime is the emergency change set based on
`acad8eee927da02fd8bb1c62496561fa9b5916a3`, running Node.js 24,
PostgreSQL 18.7 and Chromium over a loopback TLS proxy. Evidence is retained
in `/workspace/shared/cloudforge-production-verification/emergency-qualification`.
Use draft PR #24’s checks to verify the submitted source SHA and hosted
environment. Physical equipment was outside this fixture.

### Diagnostic snapshot contention regression

The baseline production build at
`286735add94ac4427d5b3213955656c8956106a2` took exclusive row locks for
snapshots. The follow-up uses shared row locks on the opt-in record and the
approved request. Mutations still require exclusive locks in the same order.
The restricted-role regression proves two snapshot reads complete while
shared locks are held, observes the revocation waiting on those locks and
verifies denial after revocation returns.

A one-tenant PostgreSQL 18.7 fixture compared one-minute windows on a local
standalone build behind the same TLS proxy and a 2-CPU, 8 GiB execution limit.
Each window covers telemetry reads, SOP list/detail, diagnostic list/snapshot
and idempotent acknowledgement replay. All responses succeeded. Both builds
retained a single acknowledgement and scoped approval state.

| Clients | Baseline p95 | Follow-up p95 | Snapshot p95 before | Snapshot p95 after |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 481.29 ms | 452.81 ms | 579.07 ms | 481.52 ms |
| 200 | 1124.97 ms | 995.56 ms | 1294.43 ms | 1031.80 ms |

Throughput was effectively unchanged. At 100 clients overall p99 rose from
596.50 ms to 694.22 ms. At 200 clients it fell from 1428.55 ms to 1361.48 ms.
The 200-client workload still exceeds the provisional target. Retain the raw
JSON and regression output in the emergency qualification evidence directory.
The observations are short isolated comparisons. Production-equivalent
load, repeated windows, and emergency-module endurance remain open.

## CRM and CMMS qualification additions

The owner-confirmed current-release scope includes comprehensive CMMS,
centralized CRM and the original AI and voice capabilities. Migrations 028
through 030 add customer identity and relationships, controlled maintenance,
and exact-decimal quote revisions. The [scope register](original-product-traceability.md)
tracks open requirements and the [module guide](commercial-crm-cmms.md)
records operator workflows and rollback prerequisites.

New fixture evidence advances gates 1, 6, 7, 8 and 12. The two-license sandbox
verifies the CRM entitlement and tenant scope, quote-to-project conversion,
work-order scheduling and completion, alarm-to-maintenance linkage, and
preservation of historical customer text during migration. Full module and
role qualification, the restricted customer portal, financial reports,
broader AI workflows and production-equivalent staging remain open.

The revised production-mode test harness includes customer reads and
controlled maintenance writes and checks transactional reconciliation in
both tenants. Prior environment and endurance figures retain their original
commit and workload scope. The expanded commercial candidate requires
its own performance and recovery evidence. The technical and commercial
release decisions remain NO-GO.

### Customer access and service qualification

The customer portal adds an explicit customer and tenant boundary on the
existing account, session and licensing architecture. Migration 031 is
commercial. The isolated gate 4 tests exercise invitation redemption,
authenticator enrollment and use, recovery-mode restrictions and active
session revocation. Gates 6–8 now include customer-specific equipment and
persisted service request tests. Customer project, document, maintenance and
report publication, external security review and site support policy remain
part of the approved scope and require qualification. Hosted evidence is
associated with the exact head of draft PR #24.

The follow-up for gates 1, 6, 7, 8 and 12 applies migration 032 and turns
an accepted customer quote into one existing Field Service job. The
PostgreSQL 18.7 integration fixture uses two signed tenants and distinct
customers in the same tenant. It checks administrator approval, replay,
cross-customer and cross-tenant denial, and field-service entitlement
withdrawal. The job follows the existing scheduled, in-progress and
completed lifecycle, with the final status visible in customer history.
The new association remains subject to full commercial gate qualification.

### Work-order evidence and request performance

Migration 033 adds tenant-scoped, immutable work-order attachments. The equipment workspace accepts evidence before a work order is submitted or cancelled. Files are limited to 10 MiB and 12 per order. The upload and download routes reuse the protected scanner. An assigned technician can attach evidence. Unassigned viewers and unrelated tenants cannot read or modify it. The work-order row lock makes concurrent uploads at one name replay-safe and preserves evidence through completion. Both operations are audited. The existing hosted logical and encrypted restoration jobs check retained attachment bytes and their SHA-256 digest.

Gates 1, 4, 6, 9 and 10 share the request authorization changes. An authenticated route reuses its verified identity only inside the same invocation, for the same request and access mode. A new request still reads the active session, organization, user and membership. License verification retains the organization lock and combines the signed entitlement and active seat count in the next read. Reusing a parsed Ed25519 public key leaves signature, organization, validity, module and seat checks in effect on every licensed request. There is no change to entitlement semantics or RLS.

Local regression commands `npm test` and `TEST_DATABASE_URL=… npm run test:integration -- tests/integration/commercial-two-tenant-e2e.test.ts tests/integration/license-enforcement.test.ts tests/integration/licensing-foundation.test.ts tests/integration/organization-invitations.test.ts tests/integration/audit-constraints.test.ts tests/integration/engineering-direct-uploads.test.ts` ran on disposable PostgreSQL 18.7. The restricted-role fixture covers concurrent attachment replay, malware rejection using a protocol fixture, assignment, tenant and work-order scope, downloads and closure. The real-scanner tests run separately in hosted qualification. Use the exact head of [draft PR #24](https://github.com/mdelphia85/CloudForge/pull/24) for hosted verification, and the master qualification evidence for measured workloads. Commercial readiness remains NO-GO.

### SOP references in maintenance execution

Gates 6–8 cover navigation from a work order to its current published procedure. The work-order detail returns only effective, published revisions explicitly linked to that order or general procedures for its equipment. Drafts and templates remain outside the execution view. The route checks the work-order role and engineering entitlement before returning any procedure metadata. The destination opens the exact revision through the existing SOP API. Its permissions still apply independently.

### Matched production-mode authorization pilots

Gate 9 compared `8503355f48bf48206f998e869f25995381aec2f1` and `deceb0f00ef9c4ec0315900926b0f3093d34c8f1` with the unchanged, licensed two-tenant mixed HTTP workload. Each concurrency window lasted about 45 seconds on the standalone production build, Node 24 and disposable PostgreSQL 18.7. The application and database shared the same two-CPU, 8 GiB sandbox as the driver. Raw evidence is under `8503355-baseline` and `deceb0f-followup` in the master qualification directory.

| Concurrent clients | Baseline P95 | Follow-up P95 | Baseline sampled acquisitions per request | Follow-up sampled acquisitions per request |
| ---: | ---: | ---: | ---: | ---: |
| 50 | 357 ms | 399 ms | 4.02 | 3.14 |
| 100 | 742 ms | 729 ms | 3.99 | 3.13 |
| 200 | 1,433 ms | 1,458 ms | 3.96 | 3.08 |

Both tenants reconciled in every run with zero unexpected errors. The follow-up removed approximately one observed pool acquisition per request. End-to-end latency improved at 100 clients and increased in the other two windows. At 200 clients, peak queues were 231 and 235 acquisitions and sampled lock waits were zero. The 100- and 200-client runs remain above the provisional 500 ms P95 target. These measurements do not establish a latency improvement or a production capacity limit. The independent production-equivalent and final-scope endurance gates remain open. The earlier two-hour workload retains its original SHA and conditions.

The route-level profile of `40d53ea6cfeba4a98d0dbca14c35fd30ee028161` identified Operations Overview and Phase 3 Options as the two highest P95 read endpoints in the 50-, 100- and 200-client windows. The follow-up reuses the signed module snapshot within these two requests only. Other requests and tenants have independent license checks. The options handler reads its existing member and item projections in one scoped SQL statement. It omits inventory for a customer without the entitlement, and the endpoint schema and response ordering are retained.

### Agreement lifecycle and restoration

Gates 1, 6–8, 11 and 12 now include internal customer agreements via
`/api/customers/[id]/agreements`. Migration 034 binds immutable revisions and
covered facilities and assets to the same tenant and customer. Approval
requires a different administrator. Pending revisions leave the approved
snapshot available. The client loads agreements on demand, so ordinary
customer detail requests add no agreement database calls.

`npm run test:integration -- tests/integration/commercial-two-tenant-e2e.test.ts tests/integration/audit-constraints.test.ts`
uses a disposable PostgreSQL 18.7 fixture and the restricted application role.
The expected record is one successful update for competing submissions,
independent approval and archival, preserved history, and zero record changes
or disclosure to denied customers, tenants and portal accounts. The on-premises
logical and encrypted restore steps verify the approved revision, pending
revision, equipment relationship, audit event and three forced-RLS tables.
The local suite passed 206 integration tests. Three tests requiring ClamAV
are delegated to the hosted real-scanner job. The separate fault-injection run
left the disposable database on migration 033 after SQLSTATE 22012 and then
applied 034 on retry. The upgraded clone returned one intact agreement to
its own tenant and zero to an unrelated tenant. Chromium exercised staff
drafting, independent approval and saved facility and equipment coverage.
The agreement form and approved view passed scoped axe and reflow checks at
all seven widths from 320 to 1920 pixels.
Exact hosted outcomes are available on the [candidate PR](https://github.com/mdelphia85/CloudForge/pull/24).

### Maintenance materials, purchasing and reconciliation

Migration 035 adds explicit tenant-scoped relationships between maintenance
work orders, stock reservations, purchase requisitions and orders. It keeps
historical work, inventory and manual procurement records. Work-order scope
and the Inventory entitlement protect reservation management. Purchasing
staff convert a requisition through the ordinary purchase-order workflow.
The database prevents concurrent duplicate active orders. Partial receipts
update the same inventory stock and return requisition and order status to
the work order. An unreceived order can be cancelled and replaced.

Gate 6–8 qualification exercises the full linked lifecycle in isolated
PostgreSQL 18.7. Duplicate submissions must return the same records. Another
work order or tenant must receive no material details from a caller-supplied
identifier. Reserved parts must follow the correct work order, and returned
parts must restore exact stock and offset the issue cost. Linked maintenance
receipts replenish stock without duplicating the project material expense.
The fixture compares 6.500 remaining units, six movements and a zero net
maintenance material cost after both returns and closure.

Gate 12 qualification adds a reserved spare, requisition and linked order to
the existing logical and encrypted restoration fixtures. Release is still
NO-GO while the remaining product, performance, deployment and security
requirements are open. The [customer operating procedure](commercial-crm-cmms.md)
documents the verified workflow and how to handle outstanding supplier orders.

The upgrade rehearsal for `6a8d64f16ea5cbb2a1f2a37960892ba62b63a949`
started from the 034 schema at `df24a557dddb55f72a6f8dda69298c34eb3b4c45`.
In PostgreSQL 18.7, a fault at the end of migration 035 had to leave the
prior schema and project data intact. The retry had to apply 035 and the cloned
database had to return one linked reservation and requisition to the owning
tenant and zero to an unrelated tenant. All three assertions passed in
`final-commercial/migration-035-clone-proof.log`.

### Commercial candidate branding and development dependency

The candidate integrates the approved artwork and browser suite from
`432e6a3a4e13e2de9e23eca13ea86e83c845c907`. The asset bytes match that
revision. The candidate's purchasing tables now support keyboard scrolling
and use higher contrast for column headings.

The full application dependency audit identified GHSA-3924-r96c-gp9w in
development-only `minimatch` 11.0.9 under `@typescript-eslint/typescript-estree`.
The audit showed one low advisory and seven affected dependants. The production
application and both gateway dependency scopes reported zero findings. The scoped
override updates the affected copy to 11.0.10. A repeat of all four npm audits
reported zero findings. The audit JSON is in the `final-commercial` evidence
directory. This change is separate from the earlier rollback fixture findings.

### Customer-facing agreement summaries

Migration 036 makes publication separate from approval. A staff administrator
can publish an explicit customer-facing summary of an approved revision for an
active customer. The portal returns the published revision only to a currently
granted, authenticator-verified customer under the CRM entitlement. Internal
terms, draft changes and associated equipment identifiers stay in the staff
workspace. Withdrawal and archival remove the current portal publication.
An append-only publication record and audit event retain the history.

The PostgreSQL 18.7 integration fixture checks same-tenant customer separation,
cross-tenant denial, concurrent publication, revision replacement and archival.
The browser fixture checks staff publication, authenticator enrollment,
customer visibility, withdrawal and persisted history. The recovery checks
cover the live publication pointer, exact revision, summary, audit and forced
row-level security in the logical and encrypted backups. Contract files,
customer acceptance and renewal notifications remain technically open.

### Matched concurrency pilot after branding integration

Exact source `1986ce749d1640de2d3dafe6647cdebfa8186507` ran the existing
mixed inventory, CRM and maintenance profile for at least 45 seconds at each
concurrency. Two licensed tenants used PostgreSQL 18.7 and a standalone Next.js
build. The application, database and driver shared two CPUs and 8 GiB of RAM.
The result recorded 26,662 requests and zero unexpected errors. Inventory,
scheduled maintenance and work requests reconciled for both tenants in each
window. The 50, 100 and 200-client P95 results were 375, 924 and 1,181 ms.
Customer detail was the slowest read at each concurrency. At 200 clients,
the pool queued up to 228 acquisitions and the worst sampled acquisition P95
reached 581 ms. Samples recorded zero database lock waiters. Establishing the
cause of the latency increase and qualifying production capacity require
longer matched runs. Final-scope two-hour endurance remains open.

At `1bbcb26149697832a28d0e2e48b2a3367fe53d54`, the same 50, 100 and 200-client
profile measured P95 values of 337, 635 and 1,177 ms. An additional 200-client
diagnostic run logged pool waits and categorized query durations without
recording SQL arguments. Most sampled customer statements completed in under
14 ms at P95, while overall P95 was 1,167 ms. Customer detail now retrieves its
six bounded operational collections in one SQL round trip. The same database
transaction retains the CRM entitlement checks, customer scope and row policies.
The PostgreSQL 18.7 restricted-role plan returned one related project, asset,
maintenance order and service job from 501 synthetic customer records at
0.324 ms server-side. It visited zero related tables when their matching
entitlements were disabled. See the query plan and integration results in the
`final-commercial` evidence directory. End-to-end capacity remains open.

The on-premises browser job at `1bbcb26149697832a28d0e2e48b2a3367fe53d54`
created its synthetic customer as prospective, then tried to publish an
agreement summary. Publication correctly requires an active customer. The
browser suite now chooses Active during creation and checks the publication
HTTP response as well as the displayed revision.

### Purchase-order receipt and procurement regression

For Gates 6 through 8, the receipt form now reuses a pending receipt key when
reloaded in the same tab. Creation and receipt require the Purchasing and
Inventory entitlements on the server. The receipt transaction rejects attempts
to reuse the key with different receipt details and returns a conflict if a
stock or line quantity would exceed its database range. Local isolated browser
and PostgreSQL 18.7 tests verified recovery from a lost committed response
and an aborted database transaction. See the [functionality audit](commercial-functionality-audit.md#purchase-order-qualification-reconciliation)
for the tested base, procedure and persisted results.

The hosted run for `a5feb3c536a44d25a819790745cd58d131e8e4c1`
passed the PostgreSQL integration, dependency audit, lint and production
build jobs. Its on-premises browser job stopped in the legacy purchasing
workspace because two test requisitions shared the same item name. The
fixture now identifies its row using the project code and item name.
[Run 47536314657](https://github.com/mdelphia85/CloudForge/actions/runs/47536314657)

### Published SOPs in operational workspaces

For Gates 6 through 8, contextual procedure links now open effective,
published revisions for their originating equipment, project, maintenance
order, production job, engineering document or Field Service job.
PostgreSQL 18.7 integration checks against the follow-up worktree based on
`a5feb3c536a44d25a819790745cd58d131e8e4c1` passed 35 tests across the
commercial two-tenant, Phase 3 and license suites. They checked that
unassigned viewers and a second tenant could not open scoped records
and that linked work orders could open and download the published
revision. A Chromium run against the isolated standalone build exercised
project navigation, independent review and publication, export and
withdrawal. After withdrawal the database retained revision 1 as archived
and revision 2 as draft. The browser verified the page at all seven
supported viewport widths. See `sop-and-procurement-integration.log`,
`sop-scoped-browser.log` and `published-procedures-*.png` in
`final-commercial/follow-up-qualification`. Full Issue #26 qualification
remains open.

Hosted run 47537371406 for `67178fd35e8b11a4cfa8cd03620cb7787385f9da`
passed 55 unit tests and 210 PostgreSQL integration tests. The on-premises
job passed the new procurement and SOP browser flows and the scoped SOP axe
check. A later browser selector matched both the customer denial message and
the framework's route announcer. The fixture now verifies the denial message
directly. Run 47537371406 did not qualify the on-premises gate.
[Hosted log](https://github.com/mdelphia85/CloudForge/actions/runs/47537371406)

### Purchase-order search and paging

The purchasing workspace can now find older orders by number and status.
The server applies tenant and order filters before retrieving line items.
The deterministic cursor preserves ordering even when order creation times
tie. In the follow-up worktree based on
`67178fd35e8b11a4cfa8cd03620cb7787385f9da`, the two focused PostgreSQL 18.7
suites passed all 32 tests. The Chromium run covered both page directions,
search, and the existing lost-response, receiving and cancellation checks.
See `purchase-pagination-integration.log` and `purchase-pagination-browser.log`
in the shared evidence directory. Full first-customer qualification remains
open.

An isolated restricted-role PostgreSQL 18.7 comparison used 4,000 synthetic
orders with five lines each. The previous and revised query returned identical
first pages. Across four interleaved warm runs, median server-side execution
fell from 199.6 ms to 12.7 ms. The revised query also identified whether a
second page existed. See `purchase-page-plan.mjs` and `purchase-page-plan.log`.
This measures the order query only.

The two-tenant mixed HTTP baseline at
`67178fd35e8b11a4cfa8cd03620cb7787385f9da` used PostgreSQL 18.7 and one
30-second measured window per client count on the two-CPU local environment.
P95 was 342 ms at 50 clients, 638 ms at 100 and 1,214 ms at 200. Each
window recorded zero unexpected errors and passed persisted record
reconciliation. See `license-baseline-{50,100,200}` under
`final-commercial/follow-up-qualification`. The 100- and 200-client results
exceeded the provisional 500 ms objective. The final two-hour test remains
open.

### Supplier administration

Staff with Purchasing entitlement and an administrator or operator role can
update a supplier's contact information, lead time and availability.
Existing orders keep their supplier association. New orders require an
active supplier, and the purchase-order transaction holds a supplier lock
until it commits. An edit requires the displayed revision, and the audit
event commits with the edit.

In the follow-up worktree based on `7197264a010e40849474123c4ed994d831286152`,
37 focused PostgreSQL 18.7 tests passed. Checks included stale concurrent
edits, rollback when the audit write failed, denied foreign-tenant, viewer
and unlicensed updates, and preserved order history. Isolated Chromium
verified editing, persisted deactivation across reload, reactivation, and
active supplier choices. See `supplier-lifecycle-integration.log` and
`supplier-lifecycle-browser.log` in the shared evidence directory.

### Mixed CRM and maintenance endurance preparation

The dedicated public-repository workflow uses a standard GitHub Linux runner.
It records the synthetic workload metrics and reconciliation in its job log
and runs without an uploaded Actions artifact or npm cache. The repository
was confirmed public on 2026-12-05. GitHub documents the standard Linux runner
as free for public repositories and excludes job logs from artifact storage.
[Runner and storage billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions)

The workload now records CRM activities and rejects the same write across
tenant boundaries. It reconciles persisted activity counts alongside work
orders, scheduled maintenance and inventory. The first 50-client isolated
pilot passed with 6,542 requests, 112 expected denials, 56 expected replays,
333 ms P95 and zero unexpected errors over 30.57 measured seconds. Both
tenants retained 14 activities and 14 controlled maintenance requests.
This pilot used the supplier follow-up based on
`7197264a010e40849474123c4ed994d831286152`, PostgreSQL 18.7 and a standalone
build. Its evidence is in `crm-cmms-pilot`. The full workflow still requires
the final candidate SHA and a passing post-build disk check.

Three further 30-second windows with the same mixed workload returned P95
of 387 ms at 50 clients, 604 ms at 100 and 1,153 ms at 200, with zero
unexpected errors and passing reconciliation. The two-CPU environment hit
its CPU quota in 295 of 321 measured scheduling periods at 200 clients.
The driver used about 14.5% of the total CPU quota. PostgreSQL showed zero
sampled lock waiters, while the pool recorded up to 220 waiters and a
479 ms worst sampled connection acquisition P95. These runs establish
saturation of the local test environment. A controlled hosted comparison
is still needed to establish supported capacity. Metrics are in
`crm-cmms-{50,100,200}`.

The `qualification/cloudforge-capacity` ref runs the matched 50-, 100- and
200-client pilot on the same standard public Linux runner profile as the
two-hour workflow. The `qualification/cloudforge-endurance` ref runs 120
measured minutes. Both exercise the exact pushed SHA and share the same
workflow concurrency group.

### PLC display and diagnostic expiration

In the follow-up worktree based on `20cfb92fcad0dc9dddb22c9b74516b09f2e60771`,
57 unit tests and 31 focused PostgreSQL 18.7 integration tests passed.
Standalone Chromium exercised actual signed fixture ingestion and the
15-second polling path. It verified accurate time spacing for three
chart-eligible readings, exclusion of uncertain and invalid samples, the
gateway fault state, and reconnection. The database retained six
observations, four good and one invalid, and the connected state after
recovery. Screens fit all seven supported widths. See `plc-trend-browser.log`
and `plc-trend-*.png` in the shared evidence directory.

The diagnostic regression delays the audit write on an authorized export
until the session expires. The response is HTTP 403 with no equipment
payload. The earlier successful export remains the only successful-export
audit event. The regression runs with PostgreSQL 18.7 and restricted roles.
See `plc-diagnostics-integration.log`. Issue #26 remains open for the
remaining lifecycle and recovery criteria.

### Viewer access to linked procedures

Gates 6 through 8 now apply the equipment and assignment policy to the
published SOP library, direct revision links, exports, scanned
attachments and acknowledgement. In the follow-up worktree based on
`9e791efab04a3183ea8f72b603f5f614fc1f2cee`, 31 PostgreSQL 18.7 integration
tests passed. The new check removed a synthetic viewer's work-order
assignment after publication. All applicable reads and acknowledgement
were denied, and no acknowledgement persisted. Restoring the assignment
restored authorized read, download and acknowledgement. See
`sop-viewer-integration.log`.

### Hosted capacity comparison

Run 47540390008 checked `9e791efab04a3183ea8f72b603f5f614fc1f2cee` on a
four-CPU standard public GitHub runner with 15,982 MiB RAM, PostgreSQL 18.7
and the same mixed CRM and maintenance workload across three windows.
The 50-, 100- and 200-client P95 measurements were 197 ms, 396 ms and
760 ms respectively. Throughput was 332.5, 329.1 and 330.5 requests per
second. All windows passed reconciliation and recorded zero unexpected
errors. At 200 clients the pool peaked at 226 waiters, with a sampled
acquisition P95 of 402 ms and no sampled PostgreSQL lock waiters. The
200-client result remained above the provisional 500 ms objective.
[Exact-commit capacity run](https://github.com/mdelphia85/CloudForge/actions/runs/47540390008)

### CRM response projections and air-gap archive verification

The CRM follow-up reduces connection hold time by fetching six bounded
customer sections in the existing scoped projection query. The 25
commercial regression tests passed against disposable PostgreSQL 18.7
in the worktree based on `84c2e43ed5aa21db91cec10f373ea24b65033c20`. Tests
checked the decimal string contract at the upper supported opportunity
value, date serialization, unrelated customer sections and tenant denial.
See `crm-projection-integration.log`. A matched run is needed to measure the
effect on mixed-workload capacity.

The air-gap installer preflight records the archive SHA-256 and byte
length, exact SHA, package version, platform and image configuration digests.
Five local tests checked reproducibility, archive and manifest corruption,
missing images, incompatible commit or platform, and application image
version labels. CI verifies the actual Docker archive before loading it
and checks the configuration and layers of all three images. The smoke test runs the
fresh candidate and the legacy upgrade in separate disposable projects.

Run 47582035554 verified the exact archive and loaded all three images.
Its post-load step failed when it compared Docker image IDs with archive
configuration digests. The follow-up verifies the archive configuration
digests and separately compares the Docker platform, configuration and
filesystem layers before and after loading.
[Hosted installation job](https://github.com/mdelphia85/CloudForge/actions/runs/47582035554)

Run 47582031359 exercised `1f09dae1017b2586be6879d9bb2e9d44c4b2abaf`
with the same hosted workload and runner class. P95 at 50, 100 and 200
clients was 187 ms, 367 ms and 735 ms. At 200 clients throughput was
342.5 requests per second and customer detail P95 was 754 ms. All three
windows reconciled with zero unexpected errors. This is a single set of
matched measurements. The 200-client requirement remains open.
[Exact-commit capacity run](https://github.com/mdelphia85/CloudForge/actions/runs/47582031359)

### Offline owner enrollment and linked customer workflows

Migration 037 protects platform-owner grants and grant audit records at
the PostgreSQL boundary. The installer can explicitly enroll an active
staff account as platform owner. Repeating the operation records one
grant. The PostgreSQL role checks also verify that the runtime role
retains the row locks needed for authorization checks.

Eleven focused PostgreSQL 18.7 tests passed in the follow-up worktree
based on `1f09dae1017b2586be6879d9bb2e9d44c4b2abaf`. They covered grant
retry, role denial, upgrade and rollback, and concurrent receipt replay.
An isolated standalone HTTP run enrolled MFA, installed a signed
license, linked a customer, facility, contact, project, equipment and
maintenance request, and received a purchase order in two parts. The
fixture verified that replay left two receipt rows, 5.000 units on hand,
and one owner grant. It rechecked linked records after restart and a
database clone. This used a scanner fixture. See
`platform-owner-and-procurement-integration.log` and
`fresh-offline-client-local.log`.

Hosted run 47582939726 tested
`af5903d3a2504b17b2f332b53f1b4d16227da351`. The fresh preloaded-image
installation, real scanner workflow and legacy upgrade passed. The
PostgreSQL integration job found that the readiness contract and migration
journal test still ended at migration 036. The follow-up includes migrations
037 and 038 in those checks. The readiness fixture requires HTTP 503 for
each missing migration and HTTP 200 when the complete journal is present.
[Exact-commit CI logs](https://github.com/mdelphia85/CloudForge/actions/runs/47582939726)

Hosted capacity run 47582935957 tested the same commit and workload with
four CPUs and PostgreSQL 18.7. At the default pool size of 10, P95 was
211 ms, 421 ms and 829 ms at 50, 100 and 200 clients. A second 200-client
window measured 868 ms. Two additional 200-client windows labeled as a
pool of 16 measured 860 ms and 840 ms. The test environment reported
10 connections for those windows as well. They remain useful repeated
samples at 10 connections. Every window reconciled with zero unexpected
errors. The 200-client objective remains open.
[Exact-commit capacity run](https://github.com/mdelphia85/CloudForge/actions/runs/47582935957)

### Agreement documents

Migration 038 adds immutable staff-only files tied to an exact customer
agreement revision. An upload increments the agreement version so
an administrator cannot approve the revision using the version reviewed
before the upload. Both operations require the workforce session and
applicable CRM license and MFA policy. Upload and download use the
existing required scanner policy. Downloads verify stored checksums and
carry a private no-store response. Public agreement summaries contain no
private document metadata or bytes.

Browser, plain and encrypted recovery fixtures check an upload and
download from the commercial workspace and restoration of the approved
revision's file bytes, digest and audit event. The two-tenant fixture
checks clean and rejected files, scanner unavailability, duplicate
submissions, stale approval, revision boundaries, role denials,
cross-customer denials, cross-tenant denials and persisted audit events.
Qualification of the broader agreement and production-equivalent
workflows remains open.

Run 48605309153 tested `b7494aac14c892909b8c5d265d948ac59ecccde5`.
All 213 PostgreSQL integration tests passed with a real ClamAV service.
The isolated plain PostgreSQL restore recovered the approved attachment,
including its original bytes, checksum and audit event. Hosted production
build, unit tests and dependency audit passed. The container job stopped
before encrypted restore and the browser suite because the runner's
package sources could not locate `age`. CI now installs the official
checksum-pinned Linux executable before exercising the encrypted backup.
[Exact-commit CI logs](https://github.com/mdelphia85/CloudForge/actions/runs/48605309153)

### Capacity comparison with a fixed database connection budget

At 200 clients, earlier four-CPU hosted samples recorded close to one
full CPU in the standalone application while the driver and database
also consumed runner resources. The capacity workflow now measures
two app replicas against the single-app 200-client baseline under the same
two-tenant workload, with ten total database connections in both cases.
The isolated driver dispatches requests directly in rotation and records
requests, memory, CPU and acquisition latency by process. TLS proxy
qualification is exercised separately in the on-premises workflow.

The local follow-up pilot used PostgreSQL 18.7, a webpack standalone
build, four clients and two app replicas with five connections each.
During 10.024 measured seconds, the two replicas served 633 and 632
requests, with 48 expected denials, 24 expected replays and zero
unexpected errors. Both tenants reconciled inventory, maintenance
scheduling, controlled work orders and CRM activities, and both synthetic
sessions survived the restart. This verifies the comparison harness.
See `replica-smoke-local/summary.jsonl` and `reconciliation.jsonl`.

Local Chromium in the same follow-up worktree verified keyboard draft
creation, the agreement attachment upload, independent approval and
byte-identical download across the seven configured viewport checks.
The persisted approved revision was 1, the agreement version was 3,
and the stored digest matched. The Chromium run used a single-tenant
fixture. Licensed two-tenant scanning and denial coverage is separate.
See `agreement-documents-browser.log` and `crm-agreement-documents-*.png`.

Run 48607108752 tested `fd078c26da7a2aa8972da655634aeb500ab8d06b`
with four CPUs and PostgreSQL 18.7. The 50-, 100- and 200-client
single-replica windows measured 183 ms, 365 ms and 713 ms P95, and
the 200-client repeat measured 741 ms. Two replicas with five database
connections each measured 742 ms and 703 ms P95. Throughput was about
373 and 378 requests per second with two replicas compared with about
348 and 343 in the paired single-replica 200-client windows. Every
window reconciled with zero unexpected errors. These short runs leave
the 500 ms objective at 200 clients open.
[Matched exact-commit workload](https://github.com/mdelphia85/CloudForge/actions/runs/48607108752)

The two windows labeled with a 16-connection pool also reported 10
connections because test setup replaced the shell's setting. The
capacity workflow now uses a separate test setting and verifies the
connection limit reported by every running application process before
and after restart. The local harness checks recorded eight connections
per process with a declared total of 16. Both replicas served 214
measured requests, and the same limits were confirmed after restart.
See `replica-pool-contract-local/pool.jsonl`.

The corrected capacity run 48609672198 tested
`be05fb602d4a8c904695b204b3c58f7fd3769244` with PostgreSQL 18.7
and four hosted CPUs. The 50-, 100- and 200-client single-replica
windows with 10 connections measured 170 ms, 370 ms and 724 ms P95.
The 200-client repeat measured 746 ms. The two windows with a verified
16-connection pool measured 769 ms and 817 ms. With two replicas and
five connections each, the 200-client windows measured 681 ms and
702 ms at 397 and 391 requests per second, compared with 347 and 342
requests per second on one replica with 10 connections. Each window
reconciled and recorded zero unexpected errors. The 200-client P95
objective remains open and these runs do not establish sustained capacity.
[Exact-commit capacity run](https://github.com/mdelphia85/CloudForge/actions/runs/48609672198)

### Fresh installation, customer service and maintenance reconciliation

The expanded first-customer fixture exercises staff and customer
invitations and MFA, a sales opportunity and revised quote, independent
approval and quote conversion, agreement publishing, document privacy,
customer isolation, service intake replay and service completion. The
same fixture schedules a controlled maintenance order, reserves stock,
replays requisition and receipt requests, issues and returns parts,
verifies the work independently and closes the order. The local
PostgreSQL 18.7 clone reconciled two receipts, 5.000 units on hand,
balanced material costs and a single platform-owner grant. It rechecked
the linked operational records through the standalone app after restart.
The local procedure used a scanner fixture and Docker installation
qualification remains tracked in the hosted job.
See `fresh-offline-customer-cmms-final-local.log`.

The work-order detail trace found PostgreSQL queries queued concurrently
on one checked-out client, a pattern deprecated by the driver. Equipment
detail, maintenance detail, telemetry history and alarm listings now
await each query on the same tenant-scoped connection. With deprecations
treated as errors, 31 focused PostgreSQL tests and the local standalone
first-customer fixture passed.
See `pg-single-client-regression.log`.

Run 48607125460 passed PostgreSQL integration, build, unit and dependency
checks. The on-premises workflow validated the pinned age 1.4 release
and stopped because its default generated identity uses a hybrid key
format. The backup product requires X25519 recipients. CI and the
installation guide now select X25519 with `age-keygen -pq=false`.
A local checksum-verified age 1.4 test verified encrypted recovery with
the configured identity, rejected a different private identity and
confirmed that an unsupported recipient cannot create a backup.
[Exact-commit CI logs](https://github.com/mdelphia85/CloudForge/actions/runs/48607125460)

Run 48609683664 tested `be05fb602d4a8c904695b204b3c58f7fd3769244`.
The isolated encrypted backup and restoration recovered the customer
agreement attachment with its checksum and audit record and reconciled
the linked maintenance materials. Four required jobs passed. The
on-premises job reached the agreement draft browser screen and then
hit the job timeout. The subsequent browser fixture bounds its waits
and verifies the draft-save and upload responses before advancing.
The cancelled run does not qualify the full browser or container workflow.
[Exact-commit CI logs](https://github.com/mdelphia85/CloudForge/actions/runs/48609683664)

### Encrypted restoration and simulated industrial workflow

The local first-customer run used a PostgreSQL 18.7 standalone app and
streamed a real `pg_dump` through age 1.4 using the supported X25519
recipient. It authenticated the encrypted archive and streamed it to
`pg_restore` against an empty PostgreSQL 18.7 database. The 584,535-byte
archive restored the closed maintenance order, separate completion and
verification actors, released reservation, received requisition, two
cost events balancing to 0.0000, and 5.000 units of inventory. The restored
application also returned the accepted quote, completed service records,
published warranty and identical agreement document.

The same procedure approved and published a maintenance SOP, resolved its
effective revision through the work order, created and acknowledged a
simulated stop alarm, and replayed the condition-based work request without
duplication. The restored app returned the SOP, alarm and linked request.
The isolated HTTP deployment returned a TLS-required denial for Remote
Diagnostics. This run used a scanner fixture and simulated telemetry.
The hardware commissioning and secure diagnostic deployment exercises
remain separately tracked. See `fresh-offline-industrial-restore-local.log`.

### Tenant-scoped read connections

Production resources, maintenance options and project planning now share
one tenant-scoped application transaction for each response. Project
planning still checks ownership or assignment before returning data and
applies the existing viewer service-record restriction. The test caps
each authenticated licensed operation at three PostgreSQL checkouts,
including the session and license checks. It also verifies authorization
denials for an unrelated tenant and an unassigned viewer. The 38-test
focused PostgreSQL regression passed with Node deprecations treated as
errors. See `scoped-planning-checkouts.log`.

The first matched local 200-client comparison measured 1,523 ms P95
before grouping the reads and 1,564 ms after grouping. A further trial
grouped the production resource statements into one database round
trip and measured 1,961 ms P95. The candidate retains the sequential
reads within one checkout. The local trials leave the latency
objective open. Connection-pool measurements and route timings remain
in `scoped-reads-baseline-local`, `scoped-reads-follow-up-local`,
and `production-read-batch-local`.

### Customer-facing agreement documents

Migration 039 makes agreement document publication explicit. A tenant
administrator selects documents from the approved revision. The portal
returns only those selections to the customer whose current grant
authorizes that publication. A download verifies the checksum, scans
the content, then rechecks the session, license, grant and active
publication. Replacement, withdrawal and archival close earlier links.

The local follow-up to `c1833ecce34bafc94090fe5ee52121e7f2107d14`
passed 211 PostgreSQL tests with deprecations treated as errors. The
three real-scanner-only cases require the hosted ClamAV fixture.
The controlled scan race verified that replacement during a download
denied delivery and left no successful-download audit. Chromium verified
independent approval, keyboard selection, customer MFA, an identical
download and withdrawal. All seven viewport widths and scoped axe
checks passed. See `portal-final-integration.log` and
`portal-publication-browser.log`.

The agreement browser smoke reproduced the hosted stall after the draft
and attachment had persisted. It now checks the upload response status
without reading the browser response body, correlates the rendered link
with the explicit publication request and compares the authorized
download with the uploaded bytes. The repaired local Chromium run
completed draft, upload, independent approval, publication and
withdrawal at all seven widths. See
`hosted-agreement-browser-repaired.log`. The smoke step has an explicit
timeout, and independent container and offline package checks run first.
[Hosted browser timeout on c1833ec](https://github.com/mdelphia85/CloudForge/actions/runs/48767606484)

In a separate local first-customer run, an encrypted PostgreSQL 18.7
restore recovered the exact selected document and verified its bytes
and checksum. The archive took 159 ms to create. Restoring it to an
empty database and reading the recovered business records through
the authenticated application took 2,654 ms. The fixture used a
controlled scanner, synthetic telemetry and local storage.
See `portal-publication-encrypted-restore.log`.

### Field Service work-order retries

Migration 040 gives technician notes, outcomes and status changes a
durable retry key. The existing work-order lock serializes simultaneous
requests. A retry by the same authorized technician returns the original
update, including after completion. Reusing a key for another payload or
actor returns a conflict. Existing update history remains readable.

Chromium dropped a committed response, reloaded the workspace and
retried the same update. The workstation showed one note, completed
the job and showed its read-only history. Scoped axe checks and all
seven viewport widths passed. PostgreSQL verified concurrent retry,
assignment denials, transition validation and persisted audit counts.
The combined migration 039 and 040 local PostgreSQL suite passed 212
tests. Three cases require the hosted ClamAV fixture.
The isolated first-customer exercise also replayed the quote-converted
and portal-requested jobs and reconciled their transition histories
after an encrypted restore to an empty PostgreSQL 18.7 database.
See `field-service-browser.log`, `field-service-replay-integration.log`
and `field-service-offline-restore.log`. Field Service's complete
commercial qualification remains open.

### Exact-commit hosted regression for migrations 039 and 040

All five jobs succeeded on `ce75753777c064d0fe97e52b1ac7978bbe490937`.
The archived logs record 57 application unit tests, 215 PostgreSQL
tests using the real scanner, six gateway tests and six antivirus
tests. All 284 passed with zero failures or skips in those suites.
The on-premises job verified the preloaded image manifest and isolated
installation, agreement and maintenance restore, encrypted rollback,
wrong-key and corruption rejection, retention, restart, offline
licensing and scanned attachment handling. The fresh encrypted rollback
fixture took 4,746 ms to resume authenticated reads. The development
predecessor rollback took 3,707 ms in its separate fixture. These timings
apply to fixture data and runner resources.

Four dependency audit passes and the application, PostgreSQL and
ClamAV image scans reported zero findings in their scopes. The browser
passed the repaired agreement and technician retry cases at the seven
required widths. The hosted log records 246 uploaded files, including
the screenshot index. Local Chromium screenshots were inspected for the
changed agreement and equipment surfaces. The hosted artifact was
confirmed from its upload log and metadata. Its ZIP download returned
HTTP 403 here.
[Exact-commit CI](https://github.com/mdelphia85/CloudForge/actions/runs/48771802891)
[Branding artifact](https://github.com/mdelphia85/CloudForge/actions/runs/48771802891/artifacts/16517640068)

The same run's four-second inventory smoke measured 88, 206 and 293 ms
P95 at 50, 100 and 200 clients with zero unexpected errors. It used a
smaller request mix than the longer two-tenant staged workload. The
representative 200-client performance deficit remains open. The isolated
historical rollback image reported seven moderate and one critical
dependency findings in its historical build stage. It was used only for
the reversible upgrade and rollback rehearsal.

### Preventive maintenance draft assistance

An operator can request cited checklist suggestions for selected
equipment using its effective published SOP. The provider returns step
numbers. CloudForge renders the verbatim published content and confirms
that session, license and source remain valid after the provider call.
The operator reviews the procedure, completes the schedule and
explicitly confirms review. Migration 041 retains the source revision
and equipment relationship. A superseded or archived source prevents
new scheduled work orders from the affected plan until a new plan is
reviewed. The current limit is 20 provider calls per user and 120 per
organization per rolling hour.

The isolated PostgreSQL regression covered provider configuration,
same-asset and tenant checks, invalid output, provider usage limits,
review confirmation, persisted plan and audit, successful scheduling
and blocked scheduling after archival. Chromium verified the workflow
using a controlled loopback HTTPS provider at all seven widths and
with scoped axe checks. Customer approval of a live provider, eligible
source material and allowed network paths is pending. See
`maintenance-draft-integration.log` and `maintenance-draft-browser.log`.

The review of the 320-pixel equipment screenshot found clipped connection
text in the status cards. The cards now stack below 420 pixels and the
browser checks that the status text stays inside its card at each width.

### Exact candidate reference and connection-pool experiment

The December 11 documentation checkpoint
`f8ab6379da33ce744ccf46345aa6d5b4a55fd10a` passed all five jobs.
The hosted logs confirm 57 unit, 216 PostgreSQL, six gateway and six
antivirus tests. All 285 passed. The three final image scans reported
zero findings. The browser uploaded 246 files including the screenshot
index. The job exercised preloaded air-gap installation, offline renewal,
TLS routing, recovery and rollback in its isolated environment.
[Exact-commit CI](https://github.com/mdelphia85/CloudForge/actions/runs/48852808324)
[Hosted screenshots](https://github.com/mdelphia85/CloudForge/actions/runs/48852808324/artifacts/16560076343)

The two-CPU standalone experiment on `73c37a3a45879a73d1c9143e324d62f3b5e359ce`
tested sharing the session and license checkout. The 30-second baseline
200-client P95 results were 1,291 and 1,206 ms. The trial results were 1,232
and 1,261 ms. Each window reconciled both tenants and recorded zero
unexpected errors. The first baseline used 63.0 CPU-seconds over 31.3
elapsed seconds and was throttled in 296 of 320 sampled cgroup periods.
The change reduced checkouts but did not demonstrate a repeatable P95
improvement, so the candidate retains the existing authorization path.
The patch and metrics are preserved in `combined-auth-license-*` in the
qualification evidence. The 500 ms objective and final endurance remain open.

### Equipment maintenance cost reporting

Equipment and maintenance now renders bounded, UTC-date-filtered totals
from the posted maintenance ledger. Exact-decimal material, labor and other
amounts reconcile with work-order and project records. Material returns
reduce the total. An authorized CSV export includes ledger and work-order
identifiers, uses private no-store headers and records an audit event.
The ledger does not record a currency code.

The focused PostgreSQL suite passed 32 tests. It exercised actual posted
costs and returns, scoped empty states, date validation, CSV contents,
spreadsheet formula neutralization, export audit, and tenant, role and
entitlement denial. The controlled restore fixture recovered the exact
preventive plan source and returned both maintenance cost entries with
a zero net balance. See `maintenance-cost-report-integration.log` and
`maintenance-cost-offline-restore.log`. Broader cost and financial
reconciliation remains open.

The Chromium fixture found low contrast in the table headings. The
report uses the existing equipment table styling and passed the scoped
axe checks, keyboard activation and all seven viewport widths. The
authorized download matched the posted ledger. See
`maintenance-cost-report-browser.log` and the inspected 320-pixel screenshot.

The exact reporting commit `49ec7e7c3262060e74705daa1bc57b1619f00d96`
passed all five hosted jobs, including 57 unit, 217 PostgreSQL, six gateway
and six antivirus tests. All 286 passed. The three final image scans
reported zero findings. The browser uploaded 253 files including the
screenshot index, with the cost report covered at all seven widths.
[Exact-commit CI](https://github.com/mdelphia85/CloudForge/actions/runs/48879522100)
[Hosted screenshots](https://github.com/mdelphia85/CloudForge/actions/runs/48879522100/artifacts/16571747050)

### Maintenance ledger and procurement recovery

The Chromium fixture committed a labor cost, dropped the response and
reloaded the workspace. The earlier browser code retried with a different
key, returned HTTP 201 and posted two ledger entries. Maintenance now uses
the shared browser retry mechanism for work intake, reservation, requisition,
part issue and return, and direct cost. The open tab remembers the key
until CloudForge acknowledges the action. Its reload state stores a digest
and the key. The fixture returned HTTP 200 after lost responses for each
ledger and procurement operation. It recorded one labor entry, one issue,
one return, one reservation and one requisition. The operator converted
the requisition in Purchasing, processed partial and final receipts, and
verified the received order back on the work order. Actual stock reconciled
at 5.500 from an opening 5.000. See `maintenance-ledger-retry-before.log`
and `maintenance-procurement-browser-final.log`.

### Inventory entitlement at cross-module writes

Stock issues through Production, Field Service and Maintenance now check
the signed inventory entitlement. Equipment options hide the inventory and
project pickers' datasets when their modules are unlicensed. In a restricted
PostgreSQL fixture the three attempted issues returned 403 and left ten
units in stock with no issue records. When inventory was authorized again,
the same three requests created three movements and left seven units.
The complete local PostgreSQL suite passed 215 tests with three cases
reserved for the hosted real scanner. See
`cross-module-inventory-entitlement-final.log`.

The isolated first-customer fixture started a production job for licensed
equipment, issued 1.250 units exactly once and rejected closure until it
had recorded all output and scrap. The restored PostgreSQL database held
two produced units, one scrapped unit, the original material event and 3.750
units in stock. It also reconciled the original maintenance stock balance,
customer and agreement records, and the preventive plan's approved source. See
`production-and-maintenance-offline-restore-verified.log`. Physical
commissioning and full first-customer qualification remain open.

The browser also confirmed that an assigned technician can issue a known
SKU from the work order without opening the maintenance stock catalog.
After completing the work order, the technician could return parts and
could no longer issue them. The issued unit reduced stock from 5.000 to
4.000. See `assigned-stock-browser.log`.

### Purchase receipt interruption and recovery

The isolated PostgreSQL fixture terminated the receipt transaction's
connection while the audit insertion waited, after stock, movements,
receipt, order status and costs had been written inside the transaction.
Before the fix this emitted an uncaught application connection error.
The database access layer now monitors errors on checked-out clients and
discards a failed connection. In the rerun the request returned a controlled
500, left the order and inventory unchanged, and two concurrent retries
created exactly one receipt. See
`purchasing-receipt-disconnect-integration.log` for reproduction and
`purchasing-receipt-disconnect-fixed.log` for the passing regression.

CFV-API-079 has isolated receipt qualification, supported by the browser
maintenance conversion and recovery exercise, the stock and audit
reconciliation, and the restricted-role and entitlement fixture. Exact
hosted candidate regression and production-equivalent qualification remain
separate. The surrounding purchasing module remains partially qualified.

### Diagnostic authorization through a trusted TLS proxy

A local production-mode standalone build behind a loopback TLS proxy
exercised the diagnostic lifecycle in PostgreSQL 18.7. A staff session
without MFA and a request over direct HTTP each received HTTP 403.
An operator received HTTP 409 when replaying a pending access request.
After a separate administrator enabled the equipment and approved the
request, the operator exported the simulated equipment report. The
operator received HTTP 403 immediately after revocation and again
after the application restarted. The database retained the revoked
read-only session and six audit events. Hardware and customer network
qualification remain open.
See `diagnostics-tls-browser-independent.log`.

### Capacity on c1833ec

Run 48767601015 tested `c1833ecce34bafc94090fe5ee52121e7f2107d14`
using PostgreSQL 18.7 and four hosted CPUs. Single-replica P95 at 50,
100 and 200 clients was 209 ms, 413 ms and 840 ms. The 200-client
repeat measured 830 ms. Two replicas with five connections each
measured 786 ms and 790 ms. Every window reconciled with zero
unexpected errors. These results leave the 500 ms objective open
at 200 clients. A full-duration run remains outstanding.
[Exact-commit capacity run](https://github.com/mdelphia85/CloudForge/actions/runs/48767601015)


### Hosted regression on 2026-12-11

[CI run 48774110261](https://github.com/mdelphia85/CloudForge/actions/runs/48774110261) completed all five jobs successfully on `73c37a3a45879a73d1c9143e324d62f3b5e359ce`. The [PostgreSQL logs](https://github.com/mdelphia85/CloudForge/actions/runs/48774110261/job/149945425986) report 216 passing tests across 29 files, including password recovery, license enforcement, MFA recovery and upgrade/rollback. The [on-premises logs](https://github.com/mdelphia85/CloudForge/actions/runs/48774110261/job/149945425987) confirm offline HTTP activation and renewal and persistence after application restart, successful signature archive import (daily database 28196), rejection of a digest mismatch, and browser checks including SOP Builder, PLC Live Monitoring and Remote Diagnostics. These are hosted fixture results, not physical air-gap, trusted clock rollback, live industrial hardware or commercial acceptance. The representative 200-client latency and endurance requirements remain open; no managed staging deployment or independent review is implied. No release gate is closed solely by this regression. Repeat CI on the final candidate SHA.

### Receipt recovery and short capacity comparison

Exact CI run 48882643854 tested `beec66e4025b6649049bc668a73be8c7b8971e14`.
Four jobs passed. The PostgreSQL job passed 218 tests and the local
browser verified maintenance purchasing, partial receipts and retry
behavior. The hosted on-premises job passed the encrypted restore and
all three final-image scans before failing its browser check. The
purchasing fixture matched both the new maintenance requisition and the
existing project requisition. Commit `6ec6ac62a20f6845f47bc010ea406faee54cf4fa`
selects the requested row by status. All five hosted jobs passed on the
corrected commit, including the on-premises workflow and 218 PostgreSQL
tests.
[Exact CI](https://github.com/mdelphia85/CloudForge/actions/runs/48882643854)
[Corrected browser and container CI](https://github.com/mdelphia85/CloudForge/actions/runs/48965917425)

Short-run capacity tests on the same SHA used two synthetic licensed
tenants and hosted PostgreSQL 18.7 on four CPUs.

| Clients | Pool and app instances | Seconds | Requests/s | P50 | P95 | P99 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 50 | 10 connections, one instance | 30.2 | 409 | 119 ms | 168 ms | 228 ms |
| 100 | 10 connections, one instance | 30.4 | 402 | 243 ms | 326 ms | 482 ms |
| 200 | 10 connections, one instance | 30.7 | 407 | 485 ms | 611 ms | 784 ms |
| 200 repeat | 10 connections, one instance | 30.7 | 384 | 492 ms | 766 ms | 915 ms |
| 200 | 16 connections, one instance | 31.2 / 30.7 | 336 / 352 | 506 / 530 ms | 973 / 846 ms | 1191 / 993 ms |
| 200 | 10 total connections, two instances | 30.7 / 30.9 | 424 / 426 | 456 / 464 ms | 726 / 688 ms | 912 / 900 ms |

Every window reported zero unexpected errors and verified tenant,
stock, maintenance and CRM activity reconciliation. The ten-connection
200-client run sampled up to 190 waiting acquisitions and a 310 ms
acquisition P95. More connections worsened those two measurements of
overall P95. The two-instance runs supported greater throughput and left
the 500 ms P95 objective open. Endurance and supported customer capacity
require separate evidence.
[Exact capacity run](https://github.com/mdelphia85/CloudForge/actions/runs/48882636400)

### Diagnostic approval scope and portal service request recovery

Migration 042 binds the opt-in and access request to a version of the
equipment's customer assignment and lifecycle. Upgraded requests
without that scope stay in audit history. Re-enabling equipment and
obtaining a new approval are required after a scope change. Snapshot
history uses the start of the new scope. The authenticated customer
portal lists request status and expiry for its equipment through trusted
TLS, with no staff narrative or observations in that response.

The restricted PostgreSQL 18.7 fixture exercised a CRM assignment while
read access was approved and a second decision was pending. The
superseded snapshot and note were denied, the pending approval returned
409, and a request under a freshly authorized scope returned only
post-change readings. Returning the asset to its original assignment
did not reactivate either older approval. A customer portal authenticator
saw its own scoped status and no same-tenant or foreign-tenant statuses.
The portal omitted diagnostics when telemetry entitlement was removed.
See `042-diagnostics-targeted.log`. These results cover the synthetic
workflow. Physical acceptance and independent OT/IT review remain open.

Chromium on the isolated standalone build signed in with a real test
authenticator through a loopback TLS proxy. It showed the scoped
approval at all seven supported widths and refreshed to the revoked
state by keyboard. A response interrupted after a service request
committed returned the same request ID after reload. A second concern
created a separate request. The database contained exactly those two
jobs. See `042-portal-diagnostics-browser.log` and
`portal-diagnostics-320.png` through `portal-diagnostics-1920.png`.

### CRM renewal and expiration deadlines

Migration 043 and `/api/customers/agreements/deadlines` provide a staff
queue of upcoming and overdue dates for the current approved revision.
Authorized CRM operators and administrators can acknowledge a deadline
for their own account. The database retains one immutable receipt and
one audit entry per staff member, revision and deadline type. A new
approved revision has its own queue entries. The in-product workflow
uses UTC and works without a notification provider.

The restricted two-tenant PostgreSQL 18.7 fixture checks draft and
archive exclusion, short and extended windows, revision replacement,
concurrent acknowledgement, and denials for a viewer, a portal
customer, a foreign tenant and a license without CRM. Chromium
verified the queue, keyboard acknowledgement, reload, both staff
accounts and scoped accessibility across the seven supported widths.
A native encrypted backup restored the exact acknowledgement and audit
entry in a separate database. The restored standalone app showed the
appropriate remaining deadline to the same staff member.
See `043-deadlines-targeted.log`,
`043-agreement-deadlines-browser-restore.log` and
`crm-agreement-deadlines-320.png` through
`crm-agreement-deadlines-1920.png`. This qualifies the tested
in-product workflow in isolation. Scheduled external delivery and
production-equivalent recovery remain open.

Exact CI run 48975246496 tested the diagnostic scope and portal changes
on `6ecf9cf0b431c2efa1400c38ee708d6405338773`. All five jobs passed.
The principal suites passed 57 application unit, 218 PostgreSQL, six
gateway and six signature archive tests. Scoped dependency and final
image scans reported zero findings. The on-premises job reconciled the
diagnostic request, customer assignment version, note and audit history
after restoration. The exact branding artifact includes the hosted
browser screenshots.
[CI and job logs](https://github.com/mdelphia85/CloudForge/actions/runs/48975246496)
[Branding artifact](https://github.com/mdelphia85/CloudForge/actions/runs/48975246496/artifacts/16617293071)

### Equipment and production downtime recovery

Migration 044 preserves the original equipment downtime request and
closure fingerprints so that later changes to the notes and end time
cannot invalidate a retry. The application rechecks the current staff
authorization and equipment scope. A retry returns the persisted ID
and end time. A different closure receives a conflict. The Production
Floor and Equipment workspaces preserve the operation key through a
lost response or reload and accept timestamps to the second.

The isolated PostgreSQL 18.7 regression reproduced HTTP 409 when the
original start request was replayed after closure. The corrected test
returned the original ID, retained one row and two audit events, denied
a viewer and reconciled concurrent closes. Chromium lost both initial
responses after persistence, reloaded each workspace and recovered the
original production and equipment IDs. An equipment closure committed
between the lost response and browser retry. The browser preserved that
closure.

The native fresh-customer fixture verified a maintenance-linked
downtime interval before backup and after restart and restoration to
an empty PostgreSQL 18.7 database. Both replay receipts survived.
That fixture measured 169 ms to write its encrypted archive and 2,583 ms
to a restored authenticated business read. See
`044-downtime-replay-before.log`, `044-downtime-replay-fixed.log`,
`044-downtime-browser.log` and `044-offline-restore.log`.
The workflow uses synthetic equipment and licensed business records.
These timings cover the local fixture. Full production-equivalent
recovery and physical acceptance remain open.

Exact CI run 48976286157 passed all five jobs on
`655ce24d33387194411bcfaae8825635dc03daae`, which includes migration 043.
The principal suites passed 57 unit, 219 PostgreSQL, six gateway and six
signature archive tests. The browser job checked the new deadline
workflow and the recovery job reconciled the restored deadline
acknowledgement with its approved revision and audit event. The three
final container image scans reported zero findings in scope.
[Exact CI](https://github.com/mdelphia85/CloudForge/actions/runs/48976286157)
[Branding artifact](https://github.com/mdelphia85/CloudForge/actions/runs/48976286157/artifacts/16617138927)

### License grace boundary under database contention

The authorization service reads the runtime clock after obtaining the
organization lock, reading active seats and entitlement data, and
checking the signed license. Explicit clock inputs used in validity
tests retain their existing semantics.

A PostgreSQL 18.7 regression held the organization row while a
licensed request waited and advanced the controlled runtime clock
across the grace cutoff. Before the change the request returned a
grace authorization. After the change it returned HTTP 402
`LICENSE_NOT_ACTIVE`. The targeted license, enrollment and two-tenant
suites passed 37 tests. See `license-checkout-cutoff-before.log` and
`license-checkout-cutoff-fixed.log`. Production clock management and
customer-site acceptance remain separate qualification activities.

### Exact-candidate CPU profile

The scoped 30-second profile ran the matching two-tenant mixed workload
on `b21e431fa00c518fb13b06bcbb87f440136c4e48` with local PostgreSQL
18.7, two allocated CPUs and the 10-connection pool. It recorded
6,182 requests at 196.26 requests per second, 971 ms P50, 1,442 ms P95,
and 1,695 ms P99, with zero unexpected errors and successful
reconciliation. The cgroup was throttled in 302 of 330 sampled periods
and database acquisition P95 reached 653 ms. Application samples
included socket writes, compression and Ed25519 verification.
See `b21e431-local-200-cpu-profile`. Profiling adds measurement
overhead. The four-CPU hosted capacity runs remain the comparison for
the release target.

Exact CI run 48977429483 passed all five jobs on
`b21e431fa00c518fb13b06bcbb87f440136c4e48`. The principal suites passed
57 unit, 219 PostgreSQL, six gateway and six antivirus archive tests.
The hosted fresh air-gap workflow executed the revised restoration
fixture. The final application, PostgreSQL and ClamAV images had zero
findings in the scoped scans.
[Exact CI](https://github.com/mdelphia85/CloudForge/actions/runs/48977429483)
[Branding artifact](https://github.com/mdelphia85/CloudForge/actions/runs/48977429483/artifacts/16618705427)

A controlled local compression experiment used the same 200-client
workload on two CPUs. Default application compression measured
1,130 and 1,983 ms P95. The uncompressed trials measured 1,286 and
1,088 ms. All four windows reconciled with zero unexpected errors.
The local runs varied, and the uncompressed trials remained above
500 ms. CloudForge retains its default compression. The builds and
raw metrics are in `b21e431-local-200-compression`.

### Prepared PostgreSQL authorization reads

The local two-CPU study used four matched 30-second windows with 200
clients, two licensed synthetic tenants, PostgreSQL 18.7 and a
ten-connection pool. The build differed from
`797ddeece5ea33ba4ce5d590c0475e39de445608` by the recorded prepared-read
patch. Both variants used the same application build and workload.
PostgreSQL's planning instrumentation was enabled in every window.

| Setting | Requests/s | P50 | P95 | P99 |
| --- | ---: | ---: | ---: | ---: |
| Default A | 213.09 | 894 ms | 1,248 ms | 1,768 ms |
| Prepared A | 244.87 | 761 ms | 1,259 ms | 1,554 ms |
| Prepared B | 249.53 | 745 ms | 1,054 ms | 2,010 ms |
| Default B | 213.13 | 920 ms | 1,106 ms | 1,890 ms |

Every window reconciled and recorded zero unexpected errors. Session
statement plans fell from 6,823 and 6,839 to 120 per prepared window.
Recorded planning time for that statement fell from 6.86 and 6.91
seconds to 0.21 and 0.19 seconds. Reading the signed license and
active seat count showed the same pattern. The change increased
throughput by roughly 15–17% and reduced P50 in this setup. P95 and
P99 varied between windows, and 200 clients remained above the
provisional 500 ms P95 objective.

The optimization reuses PostgreSQL plans. CloudForge continues to
query session and license state, check the signature, validate time
and seats, and enforce tenant scope. The option is disabled by
default for compatibility with poolers that lack named prepared
statement support. The standard capacity workflow includes two
matched prepared-read windows on the direct PostgreSQL fixture.
See `prepared-authorization-local-200` for raw counters, the source
patch and reconciliations.

Exact CI run 48979032987 passed all five jobs on
`797ddeece5ea33ba4ce5d590c0475e39de445608`, including the license
grace-cutoff regression. The principal suites passed 57 unit, 220
PostgreSQL, six gateway and six antivirus archive tests. The hosted
fresh-installation and recovery checks passed within their isolated
scope. The three final container scans reported zero findings.
[Exact CI](https://github.com/mdelphia85/CloudForge/actions/runs/48979032987)
[Branding artifact](https://github.com/mdelphia85/CloudForge/actions/runs/48979032987/artifacts/16618873045)

### Field Service worklog authorization during reassignment

The worklog reads assignment, parts, notes, approved program references
and install history within one tenant transaction. A shared lock on the
job serializes reassignment with that read. The HTTP response is discarded
if the database connection fails while loading any section.

A PostgreSQL 18.7 fixture blocked the note query while a second session
attempted reassignment. On `023df93b811e3534cf913ee2812010166c79669e`,
reassignment could commit while the first read was still collecting
private notes. After the correction, reassignment waited, the original
authorized response completed and the former assignee's next request
returned HTTP 403. A separate fixture terminated the database connection
during note retrieval, verified a generic HTTP 500 with no worklog, and
retrieved the original persisted record after recovery. Additional
fixtures cover administrators, operators, assigned and unassigned viewers,
a suspended user, a foreign tenant, an expired license and missing
Field Service entitlement.

The corrected patch passed 219 PostgreSQL tests locally with prepared
authorization reads enabled. Three scanner tests require a live ClamAV
fixture. Standalone Chromium passed the assigned-viewer workflow at the
seven supported widths and checked the reassignment denial. The
encrypted fresh-customer fixture restored a closed worklog linked to
CRM and a customer portal service request. It took 198 ms to write its
archive and 3,597 ms to reach the restored authenticated read. See
`service-worklog-assignment-before.log`, `service-worklog-assignment-browser.log`,
`service-worklog-full-postgresql.log` and `service-worklog-offline-restore.log`
in the shared qualification evidence. The qualification covers the
worklog GET in isolation. Full Field Service, deployment equivalence
and physical acceptance remain open.

The exact hosted prepared-read comparison ran on
`023df93b811e3534cf913ee2812010166c79669e` with PostgreSQL 18.7,
four hosted Linux CPUs, two licensed synthetic tenants, and
30-second measurement windows after warmup. The workload included
representative CRM, CMMS and inventory writes. The 50-, 100- and
200-client default settings measured 170, 303 and 624 ms P95,
respectively. At 200 clients the pool-10 repeat was 573 ms.
The two matched pool-10 prepared trials reached 523 and 442 ms P95,
with 476.50 and 551.80 requests/s, respectively. The two-replica
windows at the same total pool size reached 547 and 642 ms P95.
All windows had zero unexpected errors and reconciled the two tenants.
The prepared runs improved throughput. One prepared run exceeded
the 500 ms objective, so repeatable 200-client qualification remains
open. The runner had more than 84 GiB free after build. These short
windows leave the final 120 measured minutes outstanding.
[Exact capacity run](https://github.com/mdelphia85/CloudForge/actions/runs/48979963941)

Exact CI run 48979967947 passed all five jobs on the same SHA.
The principal suites passed 57 unit, 220 PostgreSQL, six gateway and six
antivirus archive tests. The isolated smoke job completed TLS and
replica recovery, fresh air-gap install, ClamAV recovery and browser
checks. The final image scans and application and gateway dependency
audits reported zero findings in their recorded scope.
[Exact CI](https://github.com/mdelphia85/CloudForge/actions/runs/48979967947)
[Branding artifact](https://github.com/mdelphia85/CloudForge/actions/runs/48979967947/artifacts/16619299036)

### Exact Field Service candidate verification

The preceding Field Service correction passed all five jobs on
`74de6a3a0f6732e651e0109e5b2fd46422be9fe3`. The principal suites
passed 57 unit, 222 PostgreSQL, six gateway and six antivirus archive
tests. The PostgreSQL job used actual ClamAV and prepared authorization
reads. The isolated smoke job passed browser, fresh-air-gap and
encrypted restore checks. The targeted Field Service Semgrep scan
reported zero findings across 79 rules and one TypeScript file.
[Exact Field Service CI](https://github.com/mdelphia85/CloudForge/actions/runs/49021838801)
[Branding artifact](https://github.com/mdelphia85/CloudForge/actions/runs/49021838801/artifacts/16637487468)

### Customer quote publication and decisions

Migration 045 records explicitly published quote revisions and customer
decisions in tenant-scoped immutable records. Staff draft customer-facing
terms separately from internal notes, and a second administrator approves
the complete revision. Publication shares the approved title, line items,
exact-decimal pricing and customer-facing terms. The customer portal
requires an active grant and verified authenticator. One customer decision
updates CRM and records an audit event atomically. An identical retry
returns the original decision receipt. The existing project and Field
Service conversions consume the accepted quote.

The isolated PostgreSQL and Chromium fixtures based on
`74de6a3a0f6732e651e0109e5b2fd46422be9fe3` test publication,
same-tenant customer and cross-tenant denial, MFA and CRM entitlement,
withdrawal, conflicting revision and decision, and replay. Chromium
discarded a committed response and verified the retry returned the
same receipt. It checked keyboard operation, seven supported widths
and scoped axe rules. The final local suite passed 219 PostgreSQL tests
with three real-scanner tests reserved for hosted CI. A regression
forced an audit-write failure and checked that the quote and receipt
rolled back together before a successful retry. The native encrypted fresh-customer fixture
reconciled the accepted revision, receipt and resulting CRM and Field
Service records after restart and recovery. It took 239 ms to create
the X25519-encrypted archive and 2,752 ms to reach a restored authenticated
business read. See `045-portal-quote-full-postgresql.log`, `045-portal-quote-browser.log`,
`045-portal-quote-offline-restore.log` and the corresponding screenshots
in the shared evidence. Legal signature verification, full customer
portal qualification and customer-site acceptance remain open.

### Offline license clock and activated staging readiness

Migration 046 adds a protected PostgreSQL clock checkpoint. Offline
operation records PostgreSQL UTC time before licensed requests,
enrollment and renewal. Failed business transactions retain their
clock observations. Decisions sample current PostgreSQL UTC after
database waits. The database checkpoint guards application restarts.
An in-process monotonic clock also detects abrupt backward changes
during uptime. A rollback beyond two seconds stops readiness and
licensed operations. The connected profile keeps its existing timing
path. Customers can correct the clock using the site’s trusted time
source. Recovery from a rollback of the entire database and clock
requires a separately trusted site time source.

The restricted PostgreSQL fixture first verified a licensed read,
followed by an entitlement denial that still advanced the checkpoint.
The queued-observation test verifies time is sampled after taking the
checkpoint row lock.
The fixture then seeded a future checkpoint to simulate the current
database clock being behind the last observation, verified HTTP 503
and blocked writes to the checkpoint by the app role. The restarted
standalone app preserved the checkpoint, rejected licensed reads and
license administration, returned readiness 503 with liveness 200,
and recovered after the fixture restored trusted UTC. The encrypted
fixture preserved the checkpoint and reconciled existing business
records. It took 142 ms to create the archive and 2,593 ms to reach
a restored authenticated read. The host clock was unaffected.

The restricted-role regression also exposed a staging readiness defect.
The activation command created a marker that the application could read
only if it inherited suitable default grants. It now grants exactly the
SELECT privilege required for readiness. The PostgreSQL test verifies
that the app role can read the marker, cannot insert another marker,
and returns ready once the offline clock is healthy.

Local source consists of `f888cd7904545a29a00342c1415ca93f9b5f5fd1`
plus the migration 046 and readiness changes. See
`046-offline-clock-targeted.log`, `046-offline-clock-full-postgresql.log`
and `046-offline-clock-restart-and-restore.log` in the shared evidence.
Physical clock acceptance and shared commercial staging remain open.

The preceding quote publication commit
`f888cd7904545a29a00342c1415ca93f9b5f5fd1` passed the production build,
dependency audit and application, gateway and PostgreSQL suites.
Its hosted fresh-installation and restore fixture reconciled the
quote. The browser job failed because its signed test license granted
Inventory while the new fixture needed CRM to invite a customer.
The follow-up fixture signs both entitlements and checks the
invitation HTTP response before looking for its one-time link.
The corrected Chromium fixture passed locally.
[Quote publication CI and browser failure](https://github.com/mdelphia85/CloudForge/actions/runs/49023293857)

### Engineering download revalidation

On `3674ef0a5d0abf9539c6f7ac178a9e440812fe5d`, a controlled scanner
fixture returned an engineering attachment after the technician’s job
assignment had been removed during scanning. The corrected download
revalidates the staff session, signed Engineering entitlement, unchanged
file metadata and current technician assignment after the scan. It locks
the relevant records while recording the successful audit event. Denied
responses carry no attachment and write no successful download event.

The restricted PostgreSQL fixture returned HTTP 403 after reassignment,
HTTP 401 after session expiration, and HTTP 403 after a signed license
removed Engineering. Reassigning the technician restored the exact byte
sequence and produced a single successful audit event. The same fixture
proved the Field Service worklog retains its own records without exposing
program references or install history when Engineering is unavailable.
The standalone installation endpoints also denied reads and writes without
Engineering, and the stored installation count stayed unchanged.

The standalone Chromium fixture downloaded the approved file as the
assigned technician. After a signed downgrade, it verified the disabled
capability messages at seven supported widths and scoped axe contrast.
The updated native encrypted fixture reconciled the restored engineering
file, portal decision, and scoped operational records. Its archive took
150 ms and a restored authenticated business read took 2,398 ms.
See `engineering-download-revocation-before.log`,
`field-program-entitlement-and-revocation.log`,
`field-program-entitlement-browser.log` and `field-program-offline-restore.log`
in the shared evidence. Independent review and physical device
commissioning remain open.

The full local suite passed 221 PostgreSQL tests. Three live ClamAV
checks were reserved for the hosted fixture. Lint, type checking,
production standalone build and scoped static analysis passed. The
qualified worklog method retained its isolated authorization,
persistence, browser, failure and restore coverage.

Exact CI for `3674ef0a5d0abf9539c6f7ac178a9e440812fe5d` passed all
five jobs. The principal suites passed 57 unit, 223 PostgreSQL, six
gateway and six antivirus archive tests. The disposable air-gap
container fixture verified clock rollback denial after application
restart, app-role write rejection, and restored operational data.
The corrected hosted portal quote flow and its seven-width branding
check passed. The scoped application and gateway dependency audits
and final container scans reported zero findings.
[Exact CI](https://github.com/mdelphia85/CloudForge/actions/runs/49024583044)
[Branding artifact](https://github.com/mdelphia85/CloudForge/actions/runs/49024583044/artifacts/16638383491)

### Field Service labor and costs

Migration 047 adds tenant-scoped labor time, exact decimal costs and
append-only corrections to the existing Field Service job. Assigned
technicians can record and retrieve their own time. Operators and
administrators manage rates and corrections. Cost totals remain
separate by currency and disclose unpriced minutes. Customer portal
accounts are excluded from staff work assignment.

The restricted PostgreSQL fixture on the patch based on
`ab4ddd82b413d9caef3540cf58f54f97eca497d3` covered signed entitlement,
foreign tenant and role denials, exact pricing, competing duplicate
submissions, audit rollback and replay, closed jobs and reversal
reconciliation. Chromium recorded technician time, replayed a
committed response that it had discarded and completed a reversal.
Scoped axe checks and seven viewports passed. The encrypted native
simulation restored two completed jobs and each exact 45-minute,
USD 66.8426 labor entry. It took 170 ms to write the archive and
2,952 ms to reach the restored authenticated read. See
`047-field-labor-targeted.log`, `047-field-labor-full-postgresql.log`,
`047-field-labor-browser.log`, and `047-field-labor-offline-restore.log`.
Full Field Service reporting and customer-site qualification are open.

The full local regression passed 222 PostgreSQL tests, with three
live-scanner tests reserved for hosted CI. The isolated browser and
native restore fixtures passed. Application lint, type checking and
the standalone production build passed.

Exact CI on `ab4ddd82b413d9caef3540cf58f54f97eca497d3` passed all
five jobs. The principal suites passed 57 unit, 224 PostgreSQL, six
gateway and six antivirus archive tests. The hosted disposable
production build exercised browser workflows, a real ClamAV scanner
and restored operational records. The current application and
gateway audits reported zero scoped dependency findings.
[Exact CI](https://github.com/mdelphia85/CloudForge/actions/runs/49025745502)
[Branding artifact](https://github.com/mdelphia85/CloudForge/actions/runs/49025745502/artifacts/16638958319)

Hosted CI for the Field Service labor commit
`d611eaeebfa471a7312a62a2901c89a186f57f3d` passed all five
jobs. The runner logs show 57 application unit tests, 225
PostgreSQL integration tests, six gateway tests and six antivirus
archive tests. All 294 counted tests passed with zero failures or
skips. The screenshot upload completed in the hosted browser job.
[Exact CI](https://github.com/mdelphia85/CloudForge/actions/runs/49105731892)
[Branding artifact](https://github.com/mdelphia85/CloudForge/actions/runs/49105731892/artifacts/16673275632)

### Prepared CRM and operational projections

Four matched local 200-client windows used two allocated CPUs,
a ten-connection pool, PostgreSQL 18.7 with planning counters, and
two licensed synthetic tenants. The production standalone build
combined the verified migration 047 patch with the recorded trial
patch. Both settings kept prepared authorization reads. The trial
setting also named the bounded CRM detail, shared operational lists
and production resource queries. SQL text, returned data, tenant
scope, signatures and request workload stayed the same.

| Operational plans | Requests/s | P50 | P95 | P99 | Peak sampled pool acquisition P95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Default A | 280.96 | 684 ms | 946 ms | 1,456 ms | 428 ms |
| Prepared A | 322.31 | 590 ms | 909 ms | 1,381 ms | 369 ms |
| Prepared B | 320.15 | 606 ms | 820 ms | 1,396 ms | 350 ms |
| Default B | 280.08 | 700 ms | 910 ms | 1,340 ms | 397 ms |

Each window measured roughly 31 seconds, recorded 48 expected
denials and 24 expected duplicate outcomes, and reconciled both
tenants with zero unexpected errors. The CRM detail projection
used 120 plans per prepared run, down from 660 and 657. Its
measured planning time fell from 3,099 and 2,443 ms to 450 and
549 ms. Throughput rose about 14–15%. The 200-client latency target
of 500 ms remains unmet in this environment.

The changes use the existing opt-in `DATABASE_PREPARE_READS`
setting. A PostgreSQL regression alternated between tenants with
350 and one customer facilities and compared results with preparation
on and off. It verified bounded customer histories, tenant-specific
service lists and denied access to the other tenant’s customer.
See `prepared-operational-projection-trial` in the shared evidence.

After wiring the prepared projections to the production setting,
the local full PostgreSQL suite passed 223 tests with three live
ClamAV cases reserved for hosted CI. Lint, type checking and all
57 unit tests passed.

Hosted run 49106957267 on commit
`021590ce5ffaf573069f398548a22176bc63a7fd` completed all five
jobs. Actual logs show 57 unit, 226 PostgreSQL, six gateway and six
antivirus archive tests, for 295 passes with zero failures or skips.
Scoped dependency checks reported zero findings.
[Exact CI](https://github.com/mdelphia85/CloudForge/actions/runs/49106957267)
[Branding artifact](https://github.com/mdelphia85/CloudForge/actions/runs/49106957267/artifacts/16673338325)

The matching public standard-runner capacity run used PostgreSQL 18.7,
two licensed synthetic tenants and the same production HTTP mix of reads
and controlled CRM and CMMS writes. Each row below used one replica and
ten database connections. Each run reconciled both tenants with zero
unexpected errors, including the expected denial and replay outcomes.

| Clients | Prepared reads | Measured seconds | Requests/s | P50 | P95 | P99 |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 50 | Off | 30.23 | 407.3 | 121 ms | 160 ms | 218 ms |
| 100 | Off | 30.37 | 412.6 | 240 ms | 306 ms | 406 ms |
| 200 | Off | 30.70 | 415.1 | 474 ms | 597 ms | 813 ms |
| 200 repeat | Off | 30.70 | 418.2 | 470 ms | 594 ms | 755 ms |
| 200 | On | 30.43 | 520.1 | 377 ms | 486 ms | 691 ms |
| 200 repeat | On | 30.47 | 510.2 | 385 ms | 496 ms | 705 ms |

Both prepared 200-client windows met the 500 ms P95 objective.
The default and two-replica 200-client profiles exceeded it.
The results qualify the short test windows and profile above.
Final-candidate endurance and supported-capacity qualification remain open.
[Capacity run and raw metrics](https://github.com/mdelphia85/CloudForge/actions/runs/49106953233)

### Approved agreement coverage on operational work orders

Maintenance and Field Service staff with CRM entitlement can view
references to the current approved agreements that explicitly cover the
work order’s equipment or customer facility. The work order returns only
the reference, type, revision, scope and effective dates. Assigned viewers
and the customer portal receive no staff agreement details.

An equipment-only tenant's administrator previously received a licensing
error and an empty equipment screen when the dashboard loaded gateway
administration alongside maintenance. The standalone Chromium fixture
reproduced the failure using a signed entitlement. The corrected dashboard
keeps equipment, downtime and maintenance available and explains the
Telemetry entitlement. The APIs for equipment telemetry and alarm reads and
writes enforce that entitlement alongside Equipment.

The PostgreSQL 18.7 integration suite passed 224 tests. Three live scanner
tests remained for hosted CI. A targeted run of the updated license
regression verified 403 for telemetry and alarm reads, 200 for the
equipment list and downtime, and persisted maintenance coverage under the
same license. The same test checked exact approved revisions, cross-tenant
and role restrictions, the maintenance reassignment lock, and archive
withdrawal. Standalone Chromium and scoped axe verified both work-order
surfaces at seven viewport widths. The native encrypted restore recovered
the authorized agreement references and reconciled the synthetic workflow:
218 ms for the archive and 3,885 ms to an authenticated business read.

See `agreement-coverage-licensed-*`, the tested patch, and the
`customer-coverage-*` screenshots in the shared evidence. Full
production-equivalent qualification and first-customer acceptance remain
open. This increment adds no migrations or routes.

Hosted run 49108072298 on
`586795fbe79ed88a2ff00fbdba9b18afe578f571` passed all five jobs.
Actual logs show 57 application unit tests, 227 PostgreSQL integration
tests, six gateway tests, and six antivirus archive tests. All 296
counted tests passed with zero failures or skips. Scoped dependency
checks reported zero findings.
[Exact CI](https://github.com/mdelphia85/CloudForge/actions/runs/49108072298)
[Branding artifact](https://github.com/mdelphia85/CloudForge/actions/runs/49108072298/artifacts/16674535290)

### Attachment authorization after antivirus scanning

Engineering programs, CRM agreement attachments, maintenance evidence,
and SOP attachments revalidate the current staff session, entitlement,
and record-level permission after scanning. Uploads use the current
identity before writing a record or audit event. Downloads recheck the
file or revision before recording success and returning bytes. Published
customer documents hold the current MFA-backed session, customer grant,
and approved publication in the final authorization transaction.

Five targeted PostgreSQL 18.7 cases exercised engineering role changes
and reassignment, CRM license and role changes, expired maintenance and
customer sessions, and SOP assignment changes. The denied requests
returned no attachment and did not create a successful audit record.
Allowed retries retained their data and exact file contents.

The full local PostgreSQL suite passed 224 tests with three cases
reserved for hosted ClamAV. All 57 application unit tests, lint,
type checking, and a production standalone build passed. Scoped
Semgrep ran 79 rules with zero findings and staged Gitleaks reported
zero leaks. Local Chromium verified CRM upload, independent approval,
staff download, keyboard interaction and the seven supported widths.
It also checked that project navigation exposed the effective SOP and
denied its archived revision. The encrypted fixture restored published
documents byte-for-byte and reconciled the linked operational records.
Backup creation measured 603 ms and the authenticated business read
completed in 7,953 ms.

See `file-revalidation-*` in the shared evidence. The browser and
native fixtures are isolated, and the full connected recovery objectives
and independent security review remain open.

Exact candidate `106ab08780f5ea4e5680b852a28c3e0397522cdc` passed
all five hosted jobs. The logs confirm 57 unit tests, 227 PostgreSQL
integration tests, six gateway tests, and six antivirus archive tests.
All 296 counted tests passed. The on-premises job verified authenticator
login, organization membership, an active license, and retained inventory
after recovery. Scoped dependency checks reported zero findings.
[Exact CI](https://github.com/mdelphia85/CloudForge/actions/runs/49109098812)
[Branding artifact](https://github.com/mdelphia85/CloudForge/actions/runs/49109098812/artifacts/16674960298)

### Field Service closure and retired parts

Migration 048 preserves historical completed records and requires a
timestamp and staff identity on closed work orders. Authorized staff can
close completed work. The customer portal exposes the request status.
New parts, labor, installation and update writes are rejected after
closure, and an existing request can recover its original receipt.
Previously issued retired parts can be returned against the remaining
quantity and original bin.

PostgreSQL 18.7 fixtures verified concurrent closure and return replay,
permission boundaries, exact stock balances and preservation of an existing
completed order through upgrade and migration rollback. The first full
local run found a historical comparison fixture that did not account for
the two new nullable fields. It now verifies that the original fields
match and that both new fields are null on the historical record. The
corrected focused rerun passed. Chromium verified keyboard closure,
retired-part return and seven viewport widths. The encrypted restore
preserved the closed portal and quote-linked service orders, labor totals
and related operational records. Backup creation took 1,177 ms and the
authenticated business read completed in 12,056 ms.

See `048-field-service-closure-*` and `048-closure-and-report-targeted.log`
in the shared evidence. These isolated measurements record the tested
scenario. Connected disaster-recovery qualification remains open.

Hosted run 49454553932 passed four jobs for
`f9e26117e0aa1b92e2fca3ee1605d6db8b182e69`. PostgreSQL ran all
228 integration tests successfully. The on-premises job stopped after
restoring the database because three SQL assertions still required
`completed` for service jobs now deliberately closed by the fixture.
The assertions now require `closed`, confirm the closure actor and
timestamp on both orders, and verify that their labor totals survived.
[Hosted run and failure log](https://github.com/mdelphia85/CloudForge/actions/runs/49454553932)

### Operational questions and charts

The reporting workspace recognizes six supported natural-language
questions about maintenance, Field Service, purchasing, production and
inventory. Each answer uses a fixed PostgreSQL query against the current
tenant and includes the source workspace. The API checks the staff role,
current session and signed entitlement and records only the report type
in the audit. It rejects unsupported questions and limits query time.
The application handles these requests locally in disconnected deployments.

Local PostgreSQL passed 226 tests across 29 files with three live ClamAV
cases reserved for CI. All 68 unit tests passed. The browser fixture
found table contrast and mobile overflow problems. After correction,
Chromium confirmed keyboard operation, exact chart counts, source navigation,
staff-only access, scoped axe checks and all seven viewport widths.
The native encrypted restore returned the expected two closed service
orders to the report and denied access to a customer portal account.
That fixture measured 325 ms for backup creation and 4,132 ms to an
authenticated business read. See `operational-reports-*` for local
evidence. Full production workload and broader reporting qualification
remain open.

The revised endurance pilot also checks one authorized report per tenant
write cycle. The isolated four-client run completed 1,803 requests in
10.021 measured seconds, with 50 ms P95, zero unexpected errors,
48 expected denials and 24 replay outcomes. PostgreSQL reconciled
six report audit receipts per tenant alongside stock and operational
records. See `report-pilot.BLiK7L`.

Exact CI for `638b67c8cb5d3118f5489cb93f9848c3f00316a9` passed all five
jobs. The principal suites passed 68 application unit, 229 PostgreSQL,
six gateway and six antivirus archive tests. The hosted fresh-air-gap
restore reconciled the closed Field Service records. The isolated
fresh and predecessor fixtures reached authenticated recovery in 5,264
and 3,539 ms. The dependency audits and scoped blocking container policy
passed. The current endurance run and complete first-customer acceptance
remain open.
[Exact CI](https://github.com/mdelphia85/CloudForge/actions/runs/49455863251)
[Branding artifact](https://github.com/mdelphia85/CloudForge/actions/runs/49455863251/artifacts/16839229753)

### Equipment telemetry and preventive-plan entitlements

Equipment list and detail routes now withhold machine readings, connection
state and telemetry audit events when the organization's signed license does
not include Telemetry. Equipment records, scheduled maintenance, downtime
and agreement coverage retain their own permissions. The scheduler skips
meter-based plans when Telemetry is unavailable, preserves their next
threshold and continues calendar maintenance. Meter-based plan creation
and activation require Telemetry. Pausing an existing plan remains available.

The PostgreSQL fixture removes and restores Telemetry on two separate
workflows. It checks that the existing machine readings become unavailable,
the calendar job is generated while the meter threshold is preserved, and
two simultaneous runs after renewal generate exactly one meter work order.
The fresh-customer fixture also checks calendar generation, repeated runs,
the copied checklist and authenticated recovery of the saved schedule.
Local PostgreSQL 18.7 passed 227 tests across 29 files. The three live
ClamAV cases run in hosted CI. All 68 unit tests passed, and the
standalone build, lint and type checks succeeded. The focused static
scan found zero findings across 79 rules and 11 files. The native
encrypted backup took 184 ms, and the restored tenant continued normal
authenticated reads in 4,752 ms, including the scheduled work order.
See `telemetry-and-meter-*` in the shared qualification evidence directory.

### Release signature and software inventory

The air-gap installer accepts a detached Ed25519 manifest signature and
a release public key obtained through a trusted channel. Six local
manifest tests passed, including denial of the wrong key and a manifest
whose bytes changed after signing. CI rehearses verification with a
temporary key and publishes checksum manifests with the application and
gateway lockfile inventories and CycloneDX inventories for the three
preloaded images. The local lockfile procedure produced 506 application
components and 147 gateway components and verified their SHA-256 lists.
The image inventory must pass on the candidate's exact hosted run.
Production signing-key custody and distribution require owner approval.
[Customer installation procedure](on-premises.md#verify-a-preloaded-image-bundle)

CI for `56acc7b7a894e35b1629550ccea54190d69f999c` passed lint and unit,
production build, dependency audit, and PostgreSQL. The fresh-air-gap
fixture verified the detached signature, calendar work generation,
and restart and restore. The on-premises job stopped before Trivy ran
because its new identity check compared the Docker runtime image ID
with the tar archive's configuration digest. These identify different
objects on the hosted Docker image store. The follow-up records each
runtime image ID immediately after the fingerprint-verified reload,
requires the same ID at scan time, and includes the mapping in the
inventory checksums. The high and critical vulnerability gate still
applies to each release image. The lockfile inventory was uploaded by
the successful dependency job.
[Hosted run](https://github.com/mdelphia85/CloudForge/actions/runs/49457770947)
[Lockfile inventory](https://github.com/mdelphia85/CloudForge/actions/runs/49457770947/artifacts/16841446594)

### Equipment references and voice work requests

Equipment procedure search returns literal excerpts from effective,
published SOP revisions. Each result identifies the exact revision and
step. Licensed staff can search approved equipment manuals by title or
filename, then download the exact scanned revision. The operational
SOP view directs administrators to SOP Builder for revision management.
Drafts, superseded manuals, unrelated equipment and foreign tenants are
excluded by the restricted PostgreSQL fixture. Assigned viewers can
retrieve authorized procedures under the existing equipment permissions.
The workflow works locally without an AI provider.

The equipment form waits for on-device dictation to finish or be
canceled before permitting work-order creation. A canceled capture
cannot update the form. The Chromium fixture used a deterministic
speech adapter and verified typed text, cancellation, an explicit
submit action and the saved work order. Actual microphone and
language support remain subject to device acceptance.

Chromium verified manual upload, independent approval, authorized
download, cited procedure lookup and seven responsive widths. It caught
an operational SOP link that preserved the old read-only page state.
After the link correction, it opened the exact revision in SOP Builder
and confirmed archive controls are available there. Scoped accessibility
checks passed for the source search. Local PostgreSQL passed 228 tests
with three live scanner cases reserved for hosted CI. All 68 unit tests
and six manifest tests passed. The native encrypted first-customer
fixture recovered the exact manual,
published source citation and existing business records. Its backup
took 312 ms and the recovered authenticated business read took 5,020 ms.
The focused 79-rule scan reported zero findings across four files.
See `approved-source-retrieval-*` and `dictation-capture-*` in the shared
qualification evidence directory.

### Two-hour endurance on the operational-report candidate

The standard hosted runner tested `638b67c8cb5d3118f5489cb93f9848c3f00316a9`
with four logical CPUs, approximately 16 GiB RAM, PostgreSQL 18.7 and one
production application replica. The test used 50 concurrent clients,
prepared authorization reads and a ten-connection pool. Two synthetic
tenants exercised the configured read, inventory, purchasing, CRM,
maintenance and report mix in two measured windows with a restart.

| Measured time | Requests | Requests/s | P50 | P95 | P99 | Unexpected errors |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 120.002 min | 4,606,450 | 639.77 | 79 ms | 102 ms | 117 ms | 0 |

The test recorded 3,840 expected denials and 1,920 expected replays.
Both tenants reconciled with 480 stock units, 480 controlled work
requests, 480 CRM activities, 480 report receipts and one scheduled
work order each. PostgreSQL peaked at ten observed application
connections and reported zero sampled lock waiters. Peak application
RSS was approximately 438 MiB and the highest sampled pool acquisition
P95 was 47 ms. The controlled application restart took 617 ms and
retained both sessions. These results apply to this SHA, hardware and
50-client mix. Final-candidate evidence and the supported commercial
capacity decision remain open.
[Two-hour hosted evidence](https://github.com/mdelphia85/CloudForge/actions/runs/49455865493)

### Hosted capacity and PostgreSQL security update

All five CI jobs passed on `cd89680910a2bf3a6ccc7f795047724210fc3662`.
The principal suites passed 68 unit, 231 PostgreSQL, six gateway and six
antivirus archive tests with zero failures or skips. Hosted CI verified
the signed offline image manifest, the scoped CycloneDX inventories,
browser role workflows and the fresh-candidate and predecessor restores.
The restores reached authenticated reads in 5,046 and 3,504 ms.
[Exact CI](https://github.com/mdelphia85/CloudForge/actions/runs/49610965819)
[Branding artifact](https://github.com/mdelphia85/CloudForge/actions/runs/49610965819/artifacts/16913852806)

The matched capacity test used PostgreSQL 18.7, two synthetic tenants,
one replica and ten database connections. The two prepared-read windows
at each concurrency yielded these P95 measurements.

| Clients | P95, first window | P95, second window |
| ---: | ---: | ---: |
| 50 | 119 ms | 118 ms |
| 100 | 244 ms | 229 ms |
| 200 | 435 ms | 441 ms |

All measured windows recorded zero unexpected errors and reconciled
both tenants. The two 200-client prepared windows processed 596.07 and
602.72 requests per second. The unprepared 200-client profiles exceeded
500 ms. These windows qualify the tested workload and hardware profile.
They do not qualify sustained production capacity.
[Matched hosted workloads](https://github.com/mdelphia85/CloudForge/actions/runs/49610949417)

The application and ClamAV images returned zero findings within the scan
scope. The PostgreSQL image contained `krb5-libs` 1.22.3-r0, for which Trivy
reported seven findings of unknown severity with an available Alpine
update. The image recipe now requires signed `krb5-libs` 1.22.4-r0. CI checks
the installed version and rescans the built image. The updated image
requires exact-commit verification. Historical rollback-fixture dependency
findings retain their own evidence.
[Image scan and provenance](https://github.com/mdelphia85/CloudForge/actions/runs/49610965819/artifacts/16912968422)

### Patched PostgreSQL candidate and two-hour endurance

All five required jobs passed on
`01cd34288e8c8e31d5a4f71a8b7879aad956dfda`. The principal suites passed
68 unit, 231 PostgreSQL, six gateway and six antivirus archive tests
with zero failures or skips. The final PostgreSQL image contained
`krb5-libs` 1.22.4-r0. Its scan cleared the preceding seven Kerberos
records. The application and gateway dependency audits and all three
final image scans reported zero findings within their scope. The
hosted browser, offline installation and restart, manifest verification
and encrypted restorations passed. The fresh and predecessor restore
fixtures reached authenticated reads in 4,843 and 3,538 ms.
The downloaded branding archive contains 273 valid PNGs across 39
scenes, with 39 screenshots at each of the seven supported widths. The
review sampled authentication, artwork fallback, navigation, CRM,
customer portal, reports, purchasing, Field Service and emergency
workspaces at 320 and 1440 pixels. Manual accessibility and owner
visual acceptance remain open.
[Exact required CI](https://github.com/mdelphia85/CloudForge/actions/runs/49613713252)
[Branding artifact](https://github.com/mdelphia85/CloudForge/actions/runs/49613713252/artifacts/16915871551)
[Image inventories](https://github.com/mdelphia85/CloudForge/actions/runs/49613713252/artifacts/16916365072)

On the same SHA, the standard four-vCPU AMD EPYC 9V74 Linux runner
completed the representative endurance workload with one standalone
replica, PostgreSQL 18.7, ten pooled app connections, prepared
authorization reads and 50 concurrent clients. Both synthetic tenants
reconciled stock, calendar and controlled maintenance work, CRM activity
and report receipts. Both sessions remained usable after the measured
application restart.

| Measured seconds | Requests | Requests/s | P50 | P95 | P99 | Unexpected errors |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 7,200.307 | 3,093,988 | 429.70 | 109 ms | 164 ms | 365 ms | 0 |

Expected outcomes included 3,824 access denials and 1,912 replays.
Each tenant reconciled 478 stock units, 478 controlled work requests,
478 CRM activities, 478 report receipts and one scheduled work order.
[Exact endurance logs](https://github.com/mdelphia85/CloudForge/actions/runs/49614377872/job/152798749551)

The two exact-SHA short-run capacity attempts reported the following
prepared one-replica results on the AMD EPYC 9V74 runner. Both expected
tenant reconciliations and the unexpected-error criterion passed.

| Clients | Attempt 1 P95, repeats | Attempt 2 P95, repeats |
| ---: | ---: | ---: |
| 50 | 160 / 186 ms | 249 / 350 ms |
| 100 | 342 / 396 ms | 455 / 516 ms |
| 200 | 627 / 592 ms | 1,123 / 869 ms |

The reported 50-client endurance passed. The 500 ms representative
capacity objective remains open. At 200 clients, the second attempt
recorded up to 190 waiting acquisitions and a peak sampled acquisition
P95 of 875 ms. The same samples showed zero PostgreSQL lock waiters.
Supported customer topology, repeatable 200-client capacity and broader
software and customer-site qualification remain open.
[First exact capacity attempt](https://github.com/mdelphia85/CloudForge/actions/runs/49614049784/attempts/1)
[Repeat exact capacity attempt](https://github.com/mdelphia85/CloudForge/actions/runs/49614049784/attempts/2)

### SOP authorization at mutation time

SOP creation and revision changes now check the current staff session,
organization membership, role and Engineering entitlement in the same
transaction that writes the revision and its audit event. These routes
use the same authorization helper as SOP attachments. This protects
creation, review, publication, archival and acknowledgement when
authorization changes while a request is in flight.

The restricted-role PostgreSQL regression pauses an authorized request
as its body is read, then commits an operator demotion, an expired
reviewer session or a replacement license without Engineering. Each
request is denied and the persisted draft or approval state and audit
history remain correct. An injected approval-audit failure rolls back
the state change. Two competing retries then yield one approval, one
stale-version conflict and a single approval audit. The independent
reviewer publishes the approved revision. The creation regression failed
against `01cd34288e8c8e31d5a4f71a8b7879aad956dfda` and passed with the
correction. Logs are preserved in the qualification evidence directory.
The native PostgreSQL 18.7 run passed 229 tests across 29 files. Three
live-scanner cases are covered by hosted CI. Lint, type checking, all 68
unit tests and a local standalone production build passed. Chromium
verified the effective published procedure from its project, protected
the draft and archived revisions, inspected layout at all seven widths,
and reconciled the final revision states in PostgreSQL.
Full SOP and Issue #26 qualification remain open.

### Matched prepared-read replica comparison

Qualification-only commit `f10a04a055678d20ae9d4da592a91c369ff3db17`
changed only the workflow and its evidence checker relative to
`01cd34288e8c8e31d5a4f71a8b7879aad956dfda`. The job built the exact
qualification commit and used a four-vCPU Intel Xeon 6975P-C standard
Linux runner, PostgreSQL 18.7, two synthetic tenants, and ten total
application connections. It alternated one and two replicas and reversed
the order for each repeat. Both used prepared authorization reads and
the same measured workload.

| Clients | One replica P95, repeats | Two replicas P95, repeats |
| ---: | ---: | ---: |
| 50 | 105 / 106 ms | 120 / 122 ms |
| 100 | 204 / 203 ms | 262 / 258 ms |
| 200 | 399 / 395 ms | 363 / 373 ms |

Both topologies met the 500 ms P95 objective in every measured window.
Every window had zero unexpected errors and reconciled both tenants.
At 200 clients, two replicas handled 718.22–722.69 requests/s with
P99 of 472–476 ms. One replica handled 614.41–619.50 requests/s with
P99 of 532–535 ms. The checker requires exact-SHA, profile and
reconciliation evidence and fails when no topology meets the objective
in all required windows. The earlier AMD EPYC 9V74 results and this
Intel comparison apply to their tested hosts and application sources.
The final exact-candidate capacity and sustained customer capacity
decisions remain open.
[Matched hosted run](https://github.com/mdelphia85/CloudForge/actions/runs/49739409886)

### Exact SOP correction verification and dependency findings

All five exact-SHA CI jobs passed on
`7d645f169b0d0285508721352fdb81cbcc60603e`. The principal suites recorded
68 unit, 232 PostgreSQL, six gateway and six antivirus archive passes
with zero failures or skipped cases. The hosted role, scanner recovery,
offline activation and renewal, isolated installation and restore
checks passed. A separate native synthetic restore on the same source
rejected an unrelated recovery key and truncated ciphertext. It
restored the active license, the effective SOP and sole independent
approval, the later draft, and linked business records. The native
fixture recorded 238 ms to archive and 6,166 ms to an authenticated
business read.
[Exact candidate CI](https://github.com/mdelphia85/CloudForge/actions/runs/49740665357)
[Branding evidence](https://github.com/mdelphia85/CloudForge/actions/runs/49740665357/artifacts/16972866287)

The dependency audits returned zero findings within their scope. Trivy
reported two medium-severity instances of CVE-2026-137201 in the final
application image for `semver` 6.3.1 and 7.8.5. The final PostgreSQL and
ClamAV scans reported zero findings. The application findings remain
recorded against the tested image and require a patched image rescan.
[Final image scan logs](https://github.com/mdelphia85/CloudForge/actions/runs/49740665357/job/153228303433)

### CRM write authorization and release lockfile correction

Customer creation, edits, contact and quote actions, account archival
and portal grant administration use the current staff session, CRM
entitlement and membership role inside the mutation transaction.
Portal invitations use the same current authorization and acquire the
organization seat lock before validation. In the restricted-role
PostgreSQL fixture, demotion and replacement licensing blocked
in-flight mutations. Two concurrent authorized invitations competing for
one available seat returned one invitation and one capacity denial.
The authorized customer archive recorded one audit event.

The creation regression reproduced the stale authority defect on
`7d645f169b0d0285508721352fdb81cbcc60603e`. With the correction, three
targeted CRM, SOP and invitation tests and the full native PostgreSQL
18.7 suite passed. The full suite ran 230 tests successfully across
29 files, with three live-scanner-only checks reserved for hosted CI.
Lint, type checking, the 68 unit cases and a standalone build passed.
The scoped Semgrep security-audit scan reported zero findings from 22
rules applied to 188 application source files, with approximately
99.9 percent parsed.

The application lockfile now resolves the affected major versions to
`semver` 6.3.2 and 7.8.6. This preserves the major versions required by
the application and tooling. The rebuilt images for
`acd3578f57eeb0da1400f7182a175368775bc0f8` returned zero findings within
the final application, PostgreSQL and ClamAV scan scopes. The two
CVE-2026-137201 records cleared. All five required jobs passed. The
principal suites passed 68 unit, 233 PostgreSQL, six gateway and six
antivirus archive cases with zero failures or skips. The hosted
database interruption fixture recovered all 24 authenticated reads in
778 ms. Isolated read recovery and full disaster recovery have separate
verification criteria.
[Exact candidate CI](https://github.com/mdelphia85/CloudForge/actions/runs/49743267953)
[Image inventory](https://github.com/mdelphia85/CloudForge/actions/runs/49743267953/artifacts/16973776149)
[Branding evidence](https://github.com/mdelphia85/CloudForge/actions/runs/49743267953/artifacts/16974151545)

The exact capacity run on `acd3578f57eeb0da1400f7182a175368775bc0f8`
repeated the same prepared 10-connection profiles on a four-vCPU
AMD EPYC 9V74 runner.

| Clients | One replica P95, repeats | Two replicas P95, repeats |
| ---: | ---: | ---: |
| 50 | 166 / 164 ms | 185 / 196 ms |
| 100 | 331 / 328 ms | 354 / 367 ms |
| 200 | 640 / 625 ms | 621 / 603 ms |

Both tenants reconciled in every window with zero unexpected errors.
At 200 clients the two-replica windows delivered 470.36–475.91
requests/s, with P99 of 836–842 ms and up to 133 pooled acquisitions
waiting. The one-replica windows delivered 418.68–422.86 requests/s.
The checker correctly failed because neither topology met 500 ms at
200 clients. These results leave the 200-client capacity objective open
on the tested AMD configuration. The Intel results above apply to
their tested runner and source revision.
[Exact failed capacity gate](https://github.com/mdelphia85/CloudForge/actions/runs/49743261110)

### Customer portal transaction authorization

Portal account reads, published quotes, quote decisions, service
requests and agreement document retrieval verify the current customer
session and CRM entitlement inside the transaction. Grant verification
locks the owning customer before it checks the session and grant,
following the same lock order as customer revocation. Agreement
downloads recheck authorization after scanning and before delivery.

The restricted-role two-tenant regression reproduced a quote decision
using an entitlement withdrawn while the request was in progress on
`acd3578f57eeb0da1400f7182a175368775bc0f8`. The correction denied that
decision and rejected a service request whose session expired while its
body was read. The denied requests left the decision and service tables
unchanged. The lifecycle retained authenticated and idempotent quote and
service operations, foreign-customer and foreign-tenant rejection,
published-document scoping, and expired-session and withdrawn-file
rejection during scanning. Evidence is in the
`portal-current-session-*` qualification logs.

The local PostgreSQL 18.7 run passed 230 tests in 29 files, with three
live-scanner cases reserved for hosted CI. Lint, type checking, 68 unit
tests and the standalone build passed. The scoped Semgrep scan applied
22 rules to the three changed portal source files and returned zero
findings within that scope.

A disposable native standalone fixture with the portal correction
installed and renewed an offline license, enrolled a customer with MFA,
accepted a published quote, submitted and closed a service request and
restored the decision, published documents and linked business records.
The backup rejected a different key and truncated ciphertext. It took
343 ms to archive and 8,691 ms to reach restored authenticated reads.
This synthetic fixture covers the tested operational workflows.

### Candidate packaging and development dependency correction

Exact CI on `da858261d3e69ece515a05b9d13fe61e2cb85189` failed.
PostgreSQL and on-premises packaging reached an Alpine 404 before their
test setup completed. The Alpine x86-64 index advanced the three
BusyBox-family pins from 1.37.0-r32 to 1.37.0-r34. The corrected build
uses the published x86-64 revisions and retains the current aarch64
revisions. The installer tries a second official Alpine mirror for the
same package version and relies on Alpine's trusted signatures. The
local fixture downloaded the pinned BusyBox archives for both
architectures and exercised the alternate-mirror path. The hosted
image build verifies signed installation.

The same CI run reported critical advisory GHSA-p4f5-76q4-ffq7 for
Vite 8.3.5 in the development dependency tree. The scoped override
resolves Vite 8 to 8.3.7. Local resolution of the installed package
and the application dependency audit passed. Exact hosted verification
is required for the rebuilt candidate.
[Failed exact candidate CI](https://github.com/mdelphia85/CloudForge/actions/runs/49994062874)

### Customer directory transfer and API body limits

Tenant administrators can validate and apply an atomic customer master
CSV import and export a filtered customer directory. The CRM entitlement,
current administrator session and tenant scope are enforced server-side.
PostgreSQL verified that identical competing imports create each record
once, and a conflicting record rolls back the complete batch and its
audit events. The fixture reconciled filtered exports, formula-prefix
escaping and same-code records in different tenants. The commercial
CRM guide documents the supported fields and file limits.

The common JSON reader enforces its 64 KiB limit as bytes arrive.
Tests verify early cancellation, preservation of UTF-8 characters
split across chunks, and existing authorization checks on streamed
requests. The production standalone fixture returned HTTP 413 while
the chunked input was still open. Chromium used keyboard navigation
to validate a CSV, confirmed the import and downloaded its filtered
export. PostgreSQL reconciled the imported customer and audit events.
Seven viewport widths and scoped automated accessibility passed.


### December 17 exact candidate verification and capacity follow-up

Exact candidate `331d9de8f3eecd602e63a8bb4a5c6f62acb48266` passed
all five standard jobs, including the corrected BusyBox packaging and
Vite dependency audit. The primary suites recorded 78 application unit,
234 PostgreSQL integration, and six gateway tests passing. All four npm
dependency audit invocations reported zero vulnerabilities; the on-premises
job completed its blocking image policy and manifest checks. In the isolated
database interruption test all 24 affected authenticated reads recovered in
876 ms; four requests were rejected during the interruption. These are
automated fixtures, not customer-site acceptance.
[Exact CI](https://github.com/mdelphia85/CloudForge/actions/runs/49996540584)

On the exact same SHA, the four-vCPU Intel Xeon Platinum 8573C runner,
one replica, ten pooled connections, and prepared authorization reads
completed the two-hour 50-client workload.

| Measured seconds | Requests | Requests/s | P50 | P95 | P99 | Unexpected errors |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 7,200.237 | 3,087,668 | 428.83 | 118 ms | 147 ms | 162 ms | 0 |

The fixture recorded 3,836 expected denials and 1,918 replays, reconciled
both tenants' stock and controlled-work, CRM, report and scheduler records,
and retained two sessions across a 627 ms controlled restart.
[Exact endurance](https://github.com/mdelphia85/CloudForge/actions/runs/49996746895)

The separate four-vCPU AMD EPYC 9V45 capacity run on the same SHA
measured the following two repeats per prepared-read topology with ten
total application connections.

| Clients | One replica P95, repeats | Two replicas P95, repeats |
| ---: | ---: | ---: |
| 50 | 211 / 202 ms | 223 / 208 ms |
| 100 | 358 / 368 ms | 413 / 418 ms |
| 200 | 687 / 752 ms | 645 / 635 ms |

All measured windows had zero unexpected errors and both tenants reconciled.
The 200-client dual-replica windows delivered 459.20–472.49 requests/s.
The 200-client single-replica windows sampled up to 190 pool waiters and
444 ms acquisition P95; dual-replica windows sampled up to 136 waiters and
425 ms acquisition P95. No sampled PostgreSQL lock waiters were reported.
The unprepared 16-connection single-replica trials were slower than the
unprepared 10-connection samples. The evidence indicates significant
pool/acquisition pressure, but does not isolate a single root cause or
justify relaxing the capacity target. Neither topology met the unchanged
500 ms P95 objective at 200 clients; the gate remains open.
[Exact failed capacity run](https://github.com/mdelphia85/CloudForge/actions/runs/49996534830)

The follow-up extends the existing opt-in prepared-read policy to the
transaction-local tenant-setting statement, inventory listing and customer
directory listing. They use fixed statement names and unchanged SQL and
bound values; each execution still sets the current tenant only inside
its own transaction, and every request still performs the original
session, database and license checks. The existing two-tenant skew/reuse
fixture now alternates prepared and unprepared inventory and directory
reads, checks tenant-specific records, and checks unscoped inventory
visibility after the concurrent requests. The following qualification
records the exact-SHA CI and matched capacity measurements for that
change.

### Exact prepared-read candidate verification

All five required jobs passed on
`da0360ad8f375232e54cc90cca793d3449b15d7d`. The principal suites
passed 78 application unit, 234 PostgreSQL, six gateway and six
antivirus archive cases, with zero counted failures or skips. The three
candidate images returned zero findings within their Trivy scan scope.
The database interruption exercise restored all 24 authenticated reads
in 811 ms, with four denials during the interruption. Full disaster
recovery requires separate verification.
[Exact required CI](https://github.com/mdelphia85/CloudForge/actions/runs/50154835732)
[Dependency inventory](https://github.com/mdelphia85/CloudForge/actions/runs/50154835732/artifacts/17163191571)
[Image inventory](https://github.com/mdelphia85/CloudForge/actions/runs/50154835732/artifacts/17163690779)
[Hosted screenshots](https://github.com/mdelphia85/CloudForge/actions/runs/50154835732/artifacts/17163297503)

The matched capacity run used four Intel Xeon 6973P-C vCPUs and
ten total pooled connections. Both topologies met 500 ms P95 in
every measured window. All windows reported zero unexpected errors
and reconciled both tenants.

| Clients | One replica P95, repeats | Two replicas P95, repeats |
| ---: | ---: | ---: |
| 50 | 123 / 124 ms | 138 / 143 ms |
| 100 | 250 / 239 ms | 264 / 244 ms |
| 200 | 472 / 463 ms | 469 / 456 ms |

At 200 clients, one replica delivered 540.62–548.87 requests/s
and two delivered 646.10–657.77 requests/s. Two-replica P99
was 614–616 ms. These measurements qualify the tested hardware,
topologies and exact candidate for the short workload. The earlier AMD
result used a different candidate and hardware. It remains an open
capacity limitation for that tested configuration. The two-hour
endurance result on `331d9de` applies to its original source revision.
[Exact matched capacity](https://github.com/mdelphia85/CloudForge/actions/runs/50173919322)

The earlier `331d9de` required run also passed its six archive
tests. The hosted screenshots had 280 decodable exact-commit PNGs
across seven viewport widths, with 40 per width. The sampled 320px
customer import preview and 1440px blocked-artwork sign-in rendered
the exact tagline and developer credit. Manual assistive-technology
review and owner visual acceptance remain open.
[Earlier verified branding archive](https://github.com/mdelphia85/CloudForge/actions/runs/49996540584/artifacts/17088304877)

The development rollback fixture at
`6f5ff949139a45f853d13beffdd4e8c4091c8ad3` produced eight moderate
and two critical findings in the `331d9de` hosted full-dependency
build, with one moderate finding after pruning. A separate local
audit of that historical lockfile counted 12 moderate and 18 critical
entries in the full tree and three moderate entries in the
production-only tree. The audits have different resolution and reporting
scopes. The historical image remains restricted to compatibility
exercises. Candidate scan results are recorded for their exact commits.

### Encrypted recovery and staff operational edits

The managed encrypted restore retires saved sessions, unused invitations,
password-reset links and disconnected approvals in the isolated recovery
database. A controlled native PostgreSQL 18.7 fixture compared the
previous script with the correction and verified invalidation, preservation
of the source, legacy backup compatibility and refusal to overwrite an
existing destination. A separate synthetic application drill verified
denial of a previously issued customer session after encrypted restore,
fresh MFA login, continued access to the permitted quotation and file,
and renewed grant revocation. That drill measured 164 ms to archive and
8,047 ms to authenticated business reads. Hosted container verification
and separate-site disaster recovery remain separate requirements.

The equipment edit form reloads fields when the operator selects a
different equipment record. Chromium reproduced that a draft for the
first asset remained in the second asset's form on `331d9de`.
The corrected workflow preserved the first asset and reconciled the
second asset's edit and audit event. Equipment and shared operational
mutation handlers also recheck staff identity, role and signed module
entitlement within their write transactions. Restricted-role PostgreSQL
tests cover membership changes, session expiration, entitlement
withdrawal, denied writes and subsequent authorized persistence.

Chromium also reproduced duplicate Quotes panels after switching
customer records. The historical import screenshot preserves the
observed defect. Quotes and agreements now use separate component
identities for each customer. Qualification checks for one Quotes
panel and one agreements panel before the customer screenshot and
after selecting an imported customer.

### Current authorization for purchasing receipts and maintenance intake

Purchasing receipts recheck the active staff session, role, Purchasing
entitlement and Inventory entitlement within the receiving transaction.
Only a current tenant administrator can authorize an overage. Maintenance
intake rechecks the staff session, Equipment entitlement and, for
alarm-linked requests, Telemetry entitlement before creating work.

On the incumbent source, native restricted-role fixtures reproduced
receipt or work-order creation after a membership changed while a
request was in progress. The corrected PostgreSQL 18.7 fixtures rejected
both writes, rejected entitlement withdrawal, and preserved the stock
balance, receipt and movement ledgers and work-order records. Authorized
follow-up operations retained idempotency and the linked CMMS purchasing,
receiving, return and closure sequence. The earlier isolated receipt
qualification is retained as historical evidence. The confirmed
current-authority gap requires exact follow-up hosted requalification.

### December 18 container security correction

The exact required run for `471385f2c51ee3fddbee4cf5ba922abaffc217c9`
passed four jobs. The principal suites passed 78 application unit,
236 PostgreSQL, six gateway and six antivirus archive tests with no
counted failures or skips. The hosted
encrypted recovery step verified retirement of restored credentials
before the image scan stopped the on-premises job. Final browser
and branding qualification did not run in that job.

Trivy reported three high, three medium and three low findings in
each of the application, PostgreSQL and ClamAV images. The blocking
records were CVE-2026-124747 on BusyBox, busybox-binsh and ssl_client
1.37.0-r34. Alpine lists 1.37.0-r35 as the fix for that advisory and
two additional BusyBox advisories. The shared installer now pins all
three packages to 1.37.0-r35 and still verifies the installed versions.
Local checks verified signatures and signed payload digests for all
three x86-64 repository packages and confirmed identical files on the
two official mirrors. Exact hosted rebuild and rescan are required.
The inspected official AArch64 mirrors did not yet provide the fixed
archives. The installer fails before installing packages in that case.
[Exact failed image scan](https://github.com/mdelphia85/CloudForge/actions/runs/50396834473)
[Alpine 3.24 advisories](https://secdb.alpinelinux.org/v3.24/main.json)

The paired capacity run for that commit used four AMD EPYC 9V74 vCPUs
and ten total database connections. All windows reconciled both tenants
with zero unexpected errors. Every 50- and 100-client window met the
500 ms objective. Every 200-client window exceeded it.

| Clients | One replica P95, repeats | Two replicas P95, repeats |
| ---: | ---: | ---: |
| 50 | 148 / 246 ms | 187 / 237 ms |
| 100 | 472 / 328 ms | 374 / 484 ms |
| 200 | 674 / 571 ms | 555 / 630 ms |

The two-replica 200-client windows delivered 510.94–542.39 requests/s
with P99 of 722–899 ms, up to 148 waiting acquisitions and a worst
sampled acquisition P95 of 425 ms. The 200-client objective remains open
on that tested configuration.
[Exact failed capacity gate](https://github.com/mdelphia85/CloudForge/actions/runs/50396829985)

After the purchasing and maintenance authority corrections, the native
PostgreSQL 18.7 suite passed 234 cases across 29 files. Three cases
require the hosted ClamAV fixture. The scoped standalone customer
exercise verified the linked receipt, stock and maintenance workflow,
encrypted restoration, denial of archived portal credentials, and
successful fresh MFA followed by scoped reads. It measured 243 ms to
archive and 23,002 ms to resume authenticated business reads, including
the MFA fixture's time window. The fixture used a controlled scanner and
an adapter to run the managed restore script with native PostgreSQL.
