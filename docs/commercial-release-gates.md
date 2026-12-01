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
- **NOT EXECUTED.** Server/host restart and system clock rollback
  resistance have not been verified. The enforcement
  code uses application wall-clock time. A persistent, trusted time policy
  for disconnected installations remains an open engineering requirement.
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
| Standalone SOP builder and predictive production AI | Outside implemented scope | Outside implemented scope | Outside implemented scope | SOP documents and maintenance checklists are represented in shipped modules. |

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

## Reverification and branch separation

Re-read the five execution logs for PR #24 run 46353266359. Each log
recorded the exact checkout of `f9cdc6a4b57e0731b366f795101f37b5566b0d02`.
Confirmed 53 unit, 187 PostgreSQL integration and six gateway tests
(246 passed), successful production compilation and dependency audits,
and empty Trivy findings for all three scanned images. PR #24 was open
and draft at the same head. This is an independent reading of existing
logs, with the tested disposable CI environment and procedure unchanged.
[Candidate CI](https://github.com/mdelphia85/CloudForge/actions/runs/46353266359)

The candidate was preserved. Branding uses separate draft PR #25 and
requires its own CI and browser results. The 30-minute test in this
register used route handlers directly. The hosted HTTP test used short
waves. A 30-minute authenticated mixed-workload multi-tenant HTTP test
and the two-to-four-hour soak remain open. So do exhaustive module and
role journeys, authorized alert delivery and retention, site collation
and rollback acceptance, physical equipment and air-gap checks, and
independent security and commercial approval. Both release decisions
remain NO-GO.
### 2026-11-30 targeted candidate regression

The tested application commit was
`f9cdc6a4b57e0731b366f795101f37b5566b0d02`. Actual job logs for
[run 46353266359](https://github.com/mdelphia85/CloudForge/actions/runs/46353266359)
confirmed 53 unit, 187 PostgreSQL integration and six gateway tests passed,
along with the production build and the three container scans.

- `npm test` passed 53 of 53 locally.
- `npm test --prefix gateway` passed six of six with network access and an
  isolated writable `XDG_CONFIG_HOME`. Initial runs encountered a Node
  runtime assertion with network restrictions and an OPC UA PKI directory
  creation error. The test configuration was corrected without changing code.
- `npm run test:integration -- tests/integration/row-level-security.test.ts tests/integration/audit-constraints.test.ts tests/integration/commercial-two-tenant-e2e.test.ts tests/integration/mfa-security.test.ts tests/integration/licensing-foundation.test.ts`
  passed 38 of 38 against a fresh local PostgreSQL 19 fixture. The initial
  invocation was stopped by the database guard before executing tests. The
  retest used a dedicated test role and database. This local two-tenant suite
  uses a scanner protocol fixture and does not extend the real ClamAV evidence.
- The sustained mixed-workload HTTP test, full browser lifecycles and
  monitoring delivery tests remain open. Local Docker daemon access was
  denied. Physical and external acceptance requirements remain open.

A second targeted regression ran the candidate's organization invitation,
organization session, license enforcement, and authentication integration
files. All 41 tests passed against the same isolated PostgreSQL 19 fixture.
The two targeted runs total 79 integration tests. These exercise lifecycle
behavior at the route-handler and database boundary. Browser lifecycle
completion and the sustained multi-tenant HTTP workload remain open.

### Advanced workflow regression and execution boundary

The tested candidate was `f9cdc6a4b57e0731b366f795101f37b5566b0d02`.
Using the dedicated local PostgreSQL 19 fixture and repository integration
harness, the following eight files passed all 32 tests without failures or skips.

```sh
npm run test:integration -- tests/integration/commercial-activation.test.ts tests/integration/customer-suspension.test.ts tests/integration/inventory-auto-reorder.test.ts tests/integration/phase2.test.ts tests/integration/phase3-workflows.test.ts tests/integration/phase4-workflows.test.ts tests/integration/phase5-alarms.test.ts tests/integration/phase5-program-regression.test.ts
```

The fixture verified commercial activation and suspension, automatic reorder,
operational workflows, alarms and program regressions against persisted data.
It emitted a node-postgres warning about overlapping client queries. The
run completed successfully. No reproducible candidate product defect was
confirmed. The local Docker daemon returned permission denied on its Unix
socket in the earlier verification. Hosted GitHub Actions remains the
container and authenticated-browser environment. The fixture tests exercise
route handlers and PostgreSQL. A hosted container run exercises packaged
services with isolated dependencies. CloudForge's authorized Railway
project lists only production. Production-equivalent staging has no
authorized target in that project. No production test or deployment was
performed.

### Recovery procedures pending owner acceptance

**Scenario A, first commercial release.** Hold the activation and stop all
writers and scheduled jobs. Record the app digest, migration count,
database version, timestamps and what writes occurred. If the release
never accepted writes, return to the pre-activation infrastructure
configuration. If it accepted writes, preserve a protected copy for
reconciliation, then restore the verified pre-cutover encrypted backup into
a fresh isolated destination. Verify hash, file bytes, authentication,
MFA, licenses, membership, audit grants and tenant isolation before any
promotion. When no supported earlier commercial binary exists, keep
service paused pending owner approval of a corrected candidate and
reconciliation.

**Scenario B, prior supported release.** Require a named supported
release, exact signed or trusted app digest, PostgreSQL and scanner
versions, required configuration and migration range. Verify an app-only
rollback against the post-upgrade schema before selecting it. Otherwise,
restore an encrypted snapshot compatible with the prior artifact into a
clean environment. Check restored identities, entitlements, files,
constraints and tenant isolation. Reconcile accepted writes since the
snapshot and obtain owner approval before promotion. An earlier
development binary is available for rehearsal. The commercial predecessor
has not been established.

For connected deployments, propose **RPO 15 minutes and RTO 60 minutes**.
Measure the age of the most recent recoverable committed record and the
elapsed time from declared interruption to authenticated service with
verified file and tenant integrity. The existing fixture measures local
restore, with separate-site transfer, customer keys, DNS cutover and
production data volumes still unmeasured. On-premises rehearsals must
include independent backup media, database collation and local access.
Air-gapped rehearsals also need physically transferred, verified images,
signature bundles and keys, with manual custody and transport times
included in site-specific RTO and RPO. These are proposed objectives.

### HTTP tenant context correction

The dedicated PostgreSQL 19 fixture exercised two independently licensed
tenants through a local Next.js HTTP listener and a restricted PostgreSQL
role. Before the fix, candidate
`f9cdc6a4b57e0731b366f795101f37b5566b0d02` returned empty scoped stock and report
reads despite successful fixture writes. In the first wave, 187 of 204
requests failed fixture assertions. Route bundles could instantiate their
own request-local store while the database pool proxy was process-global.

Candidate `b2b49d2ef71c9a692b8cb853500d15147c6de22a` uses one process-wide
AsyncLocalStorage instance. Its request data remains isolated by the
existing per-request run scope. A unit test reloads the route module
independently and verifies the route and pool-facing accessor observe the
same request state, then confirms the state is absent outside the request.
Lint, type checking and all 54 unit tests passed locally. The temporary
HTTP fixture used the existing two-tenant integration setup and substituted
HTTP transport for the concurrent inventory and report workload.

Across 1, 10, 25, 50, 100 and 200 clients, the corrected local HTTP fixture
completed 13,460 measured requests with zero failed assertions. The 50-client
wave ran 120 seconds and completed 11,807 requests at 98.24 requests/s
with 447 ms p50, 772 ms p95 and 1,934 ms p99. The independent balances
reconciled to 705 and 689 accepted receipts and duplicate replays were
rejected. The final assertion compared per-tenant report results and stock
values. Other waves covered four seconds each. This is a local development
fixture with limited disk headroom. Server CPU, database utilization,
background workloads, the 30-minute HTTP scenario and a two-to-four-hour
soak remain open. [Candidate CI](https://github.com/mdelphia85/CloudForge/actions/runs/46432412501)

### Deployment source and rollback inventory

Read-only Railway service and deployment metadata confirmed CloudForge.live
uses the CloudForge service, repository `mdelphia85/CloudForge`, branch
`main`. The successful deployed main commit is
`499440f14b4e58c0a72c43248ba580a630cce5f1`. GitHub lists zero releases.
The deployed commit identifies a possible rollback source for an isolated
rehearsal after the owner provides or approves the corresponding release
artifact and configuration. Its formal commercial support status remains
unconfirmed. The project's only accessible environment is production.

The [corrected candidate run](https://github.com/mdelphia85/CloudForge/actions/runs/46432412501)
passed all five jobs against `b2b49d2ef71c9a692b8cb853500d15147c6de22a`.
Actual job logs confirmed 54 unit, 187 PostgreSQL and six gateway tests
passed, with successful build, lint, type checking and production
dependency audits. The [on-premises job](https://github.com/mdelphia85/CloudForge/actions/runs/46432412501/job/141895359300)
exercised three browser roles, a preloaded internal network deployment,
offline license renewal and development binary rollback. Authenticated
recovery took 4.828 seconds in the fixture. Trivy reported zero findings
for all three scanned images.

Existing offline antivirus logs show disconnected signature versions 28184
and 28191, known clean and EICAR classification, stale signature rejection
and malformed CVD startup rejection. The final candidate CI verified the
scanner was ready with a database version on its internal network. A
customer archive transfer, corrupted archive recovery drill and physical
air-gap acceptance remain open.

### Exact candidate verification and customer-site acceptance

The production query change at
`d3431a66ea8ebe9b2cfc203fb104cd2082588960` passed all five jobs in
[run 46437103778](https://github.com/mdelphia85/CloudForge/actions/runs/46437103778).
Logs show 54 unit, 188 PostgreSQL integration and six gateway tests
passed. Build, lint, type checking, dependency audits, browser smoke
tests and scans succeeded. Trivy reported zero findings across the
application, PostgreSQL and ClamAV images. The on-premises job exercised
duplicate scheduler handling across two replicas and retry after a
database outage, and reported 3.118 seconds of authenticated development
rollback fixture recovery.

The optimized production-mode HTTP comparison completed 33,698 measured
requests with zero unexpected errors from the same six-wave workload.
The 120-second 50-client wave reached 214.97 requests/s with 211.47 ms
p50, 359.57 ms p95 and 451.57 ms p99. The two tenants reconciled 1,494 and
1,426 accepted receipts. The 200-client short wave's p95 was 1,395 ms
versus 1,307 ms at baseline, so the inventory SQL improvement does not
establish a general improvement at saturation. One snapshot during the
optimized run reported 10 restricted-role PostgreSQL connections,
three active and zero lock waiters, and about 325 MiB standalone RSS.
The raw comparison and plans are in the shared production verification
evidence directory. These are local fixture results.

For physical air-gap acceptance, a site operator and witness should verify
the external link is disconnected and only approved internal routes exist.
Record pre-transfer digests for images, signing keys' public references,
and scanner signature media. Boot a clean installation using preloaded
images, verify database migrations and readiness, then activate and renew
a synthetic offline license. Record scanner version and clean/EICAR
results. Test rejection of corrupted signature media while preserving
a verified last-good bundle, then recover and repeat scanning and restart.
Demonstrate encrypted backup, restoration and dual customer key custody.
Record timings and evidence without capturing private keys or customer
records. Hosted internal networks verify software setup only.

A separate local SQL rehearsal archived the 11 migration files from
Railway's deployed source `499440f14b4e58c0a72c43248ba580a630cce5f1`.
The candidate preserved a synthetic 7.125-unit stock balance and project
reference while upgrading to 24 migrations and backfilling the existing
admin membership. A cloned pre-upgrade database retained the 11-migration
schema and the same balance. This establishes source-schema compatibility
in a disposable PostgreSQL 19 instance. The production PostgreSQL service
is configured for `ghcr.io/railwayapp-templates/postgres-ssl:18`. The
exact production patch, applied migration state, application image digest,
backup compatibility and artifact custody are unverified. No live database
was queried.

A targeted Semgrep pass on the inventory change and its regression test
ran 210 rules with zero findings. A Gitleaks scan of the candidate's
optimization commit range reported zero leaks. These checks do not close
independent security or OT/IT review.

### Sustained production-mode HTTP and tenant revocation

Candidate `d3431a66ea8ebe9b2cfc203fb104cd2082588960` passed an isolated
30-minute HTTP run on the standalone Webpack production build. After a
15-second warm-up, 50 concurrent clients completed 445,407 measured
requests at 247.36 requests/s. P50 was 188.85 ms, p95 was 292.69 ms and p99
was 404.70 ms. Unexpected errors and response assertion failures were zero.
The fixture exercised inventory reads, receipts and operations overview
against two synthetic licensed tenants. Final tenant balances reconciled
to 18,567 and 18,574 receipts, with two duplicate replays rejected.
Three separate unauthenticated HTTP probes each received 401.

Sixty process and database samples recorded peak standalone RSS of
377.8 MiB, about 0.67 CPU cores used by the standalone process over the
sampled interval, 10 restricted-role connections, up to three active
connections and up to one lock waiter. Minimum workspace free space was
332.4 MiB. No production endpoint received load. The fixture did not
exercise a full cross-module workload, a two-to-four-hour soak, or a
production-equivalent topology. The raw logs, comparison, query profiles
and fixture source are retained in the shared production verification
evidence directory.

A separate production standalone HTTP test on the same candidate signed
in a synthetic member of two tenants, switched into the authorized
tenant and verified its scoped inventory. An authorized membership
removal caused the previous session's inventory and organization switch
requests to receive 401. Fresh login recovered access to the remaining
tenant, and a switch back to the revoked tenant received 403.

### Advanced qualification on the final candidate

Candidate `7f6dc36d7d0a677fbea53ccbdb1d5efc77f4cfbb` passed all five jobs
in [run 46545335546](https://github.com/mdelphia85/CloudForge/actions/runs/46545335546).
Exact checkout logs show 54 unit, 188 PostgreSQL integration and six
gateway tests passed. The hosted PostgreSQL is the on-premises 18.7
Alpine profile. The on-premises job additionally ran six archive tests,
with a real disconnected ClamAV recovery sequence. The validated database
contained main 63, daily 28196 and bytecode 339. The missing valid
generation failed the bind check, a truncated and a malformed transfer
were rejected, and clean/EICAR verdicts and loaded version persisted
after scanner recreation. The three scanned container images had zero
Trivy findings. Physical archive transfer remains a site acceptance item.

Hosted scheduler deduplication and retry following database outage
passed. Authenticated rollback fixture recovery took 4.753 seconds.
Retention, external test-channel escalation and separate-site validation
remain open. Proposed objectives and custody are in the owner package.

Local PostgreSQL 18.7 qualification used the GNU/Linux binary rather
than the hosted Alpine image. Candidate standalone HTTP tests covered
45-second 100-client and 200-client waves twice in opposite order.
Baseline runtime was `d3431a66ea8ebe9b2cfc203fb104cd2082588960`.
The optimization replaces up to eight overview acquisitions with one
tenant transaction. All 44,223 baseline and 44,949 optimized requests
reconciled with zero unexpected errors. At 100 clients p95 decreased
from 687/645 to 625/596 ms. At 200 it decreased from 1,331/1,416 to
1,149/1,309 ms. In separate instrumented 25-second windows the maximum
sampled pending acquisitions fell from 1,439 to 190, while the pool
remained capped at 10. These profiles identify queued acquisition as a
bottleneck. Higher-concurrency latency still exceeds the provisional
500 ms goal.

A focused 37-test PostgreSQL 18.7 run covered RLS, sessions, invitations,
MFA, persisted workflows, interrupted migrations and snapshot recovery.
A 45-test optimization regression covered independent tenant scopes and
operational roles. A separate real HTTP scenario created inventory and
linked projects, equipment, purchase requests, BOM, engineering metadata,
production and service records in two licensed tenants. Each overview
returned only its own records. Invalid foreign-asset associations
returned 400 and left no production records. This is an integration
case and is distinct from the measured endurance workload.

PostgreSQL 18.7 returned exact numeric sum 0.300 and rounding 1.235.
C and ICU used different accented and mixed-case ordering. Customer
collation approval remains open. A two-hour endurance run has no verified
result. The hosted on-premises job is bounded at 25 minutes and the
local shared filesystem fell to 47 MiB free before generated-cache
cleanup. Segmented high-concurrency evidence is retained separately.

Read-only Railway metadata still shows the application source
`499440f14b4e58c0a72c43248ba580a630cce5f1` on main and
`ghcr.io/railwayapp-templates/postgres-ssl:18`. Reported app variable
names are APP_ORIGIN, DATABASE_POOL_SIZE, DATABASE_URL, DEPLOYMENT_MODE
and NEXT_PUBLIC_APP_URL. No secret values were fetched. The exact
image digests, deployed database patch version and live migration state
remain outside verified metadata.
