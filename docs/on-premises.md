# CloudForge on-premises / air-gapped deployment (engineering preview)

**Commercial release status: NOT READY.** This is a portable deployment foundation,
not approval to license customer data or run unattended industrial sites.
The development branches include tenant isolation, license enforcement, MFA,
file scanning, and disposable backup/restore tests. Real customer recovery,
offline scanner-signature handling, independent security review, and controlled
production activation are still outstanding.

## Architecture

One CloudForge web container, one short-lived privileged schema-migration
container, and one PostgreSQL 18 database in a private Docker Compose network. Database storage is a named persistent volume, not an
ephemeral container filesystem. A local reverse proxy supplies HTTPS and the
site origin is configured explicitly; Railway, Squarespace, and internet access
are not required at runtime.

The existing organization singleton guard remains active until all operational
APIs, file downloads, audit rows, telemetry and gateway paths can prove
cross-organization isolation. Do not remove it to serve multiple customers.

## Preparation (authorized administrator)

Start with the tested x86-64 build configuration. The shared Alpine package
installer requires BusyBox, busybox-binsh and ssl_client 1.37.0-r35 for
all images. On AArch64 the build stops until Alpine publishes the fixed
archives in the configured Alpine 3.24 repositories. AArch64 release
qualification requires that build and its own deployment test.
[Alpine 3.24 advisories](https://secdb.alpinelinux.org/v3.24/main.json)

1. Use a current patched host with Docker Engine + Docker Compose v2.
   Restrict host administrative access, physical ports and backup access.
2. Create local `secrets/` next to `compose.yaml`. It is ignored by Git and Docker build.
3. Store two **different cryptographically random 24+ character** database passwords in
   `secrets/postgres-admin-password.txt` (schema migrator only) and
   `secrets/postgres-app-password.txt` (the web app). The web application is
   configured as PostgreSQL `cloudforge_app` with `NOSUPERUSER NOBYPASSRLS`
   privileges; never give it the schema-owner password.
4. Store the **Ed25519 PUBLIC** verification key (PEM) in
   `secrets/license-public-key.pem`. The corresponding PRIVATE license signing
   key must **never** be installed on this server.
5. On first administrator setup only, create a random **32+ character** token in
   `secrets/bootstrap-admin-token.txt`. Remove the bootstrap secret mount and
   `BOOTSTRAP_ADMIN_TOKEN_FILE` variable from the local Compose configuration
   after the account exists, then securely delete the token file.
6. Generate a new customer-specific **32-byte random MFA AES key** and store
   its 64-character hex representation in `secrets/mfa-encryption-key.txt`.
   Example: `openssl rand -hex 32 > secrets/mfa-encryption-key.txt`.
   Restrict file permissions to the installation administrator (`chmod 600`).
   Keep an **encrypted, offline recovery copy** of this key with the PostgreSQL
   recovery materials. If lost, encrypted MFA secrets cannot be decrypted. Existing users with
an unused MFA recovery code may replace an inaccessible authenticator after
a recovery-code login and password re-verification; this does not solve the
case where both the authenticator and all recovery codes are gone. Establish
a dual-authorized identity-proofing and customer-support process before
commercial launch.
7. Set `APP_ORIGIN` to the exact URL that end users visit, including
   `http://localhost:3000` only for isolated testing, or an internally managed
   HTTPS hostname for production. Reverse proxy TLS is the deployment owner's
   responsibility. By default the service listens on host loopback only;
   expose it through a hardened TLS reverse proxy on the same host.

Configure and test the HTTPS endpoint, database backups, disaster recovery
and restore process before bringing real engineering records onto the system.

For a direct PostgreSQL connection, set `DATABASE_PREPARE_READS=true`
to reuse query plans for session, license, CRM and operational reads. CloudForge still
reads the current session, membership, signed license and active seat
count for each applicable request. The default is `false` for
compatibility with transaction poolers that lack named prepared
statement support.

## Build and test on a connected staging machine

```sh
export APP_ORIGIN=http://localhost:3000
docker compose build
docker compose up -d --no-build
docker compose ps
```

Open the configured origin; use the one-time administrator setup flow and
remove the bootstrap token after setup. Confirm login, read/write stock
transactions, project creation, and safe PLC/HMI file download/upload against
non-customer sample files. Do not connect production machinery during tests.

### Enroll the offline license administrator

After the designated staff administrator signs in and enrolls their
authenticator, locate their account UUID in the signed-in
`/api/auth/status` response. On the application host, use the same
Compose files and project name as the installed stack:

```sh
docker compose run --rm --no-deps --pull never cloudforge-migrate \
  node deploy/onprem/migrate.mjs --grant-platform-owner "$STAFF_ACCOUNT_UUID"
```

The command uses the database administrator credential provided to the
migration service and records one grant. The administrator can then open
`/platform` to install the signed offline license. The same command can
be retried safely if its result was interrupted.

### Database role boundary

`cloudforge-migrate` applies migrations using the separately protected
`cloudforge_admin` database password and provisions a restricted
`cloudforge_app` role. The web container receives only the latter credential;
it cannot run administrative schema migrations or bypass PostgreSQL row-level
security as a superuser. The database volume remains persistent across restarts.

Do not enable the `CLOUDFORGE_MULTI_ORGANIZATION_ENABLED` production flag
until every API path, file repository, license policy, and industrial gateway
isolation test is green and the database role has been confirmed
`NOSUPERUSER NOBYPASSRLS`. The app readiness check is an additional
fail-closed protection and does not replace a complete security review.

## Commercial malware scanning (customer-controlled)

For commercial SaaS or on-premises deployments, PLC programs, HMI projects,
electrical schematics and mechanical schematics must pass a **private ClamAV**
scanner before CloudForge will store or serve them. The production scanner
must have verified, current malware signatures. CloudForge will return a
non-ready status and refuse file access if the scanner is unavailable.

The Compose file includes an optional internal ClamAV service. On staging,
start it with `--profile commercial`, setting
`CLOUDFORGE_CLAMAV_HOST=clamav` and `CLOUDFORGE_CLAMAV_PORT=3310`.
Only the application container may access this port: it is never mapped
outside the Docker network. For air-gapped installations, import the
scanner image, signature databases, and tested offline update procedure
using the site's approved removable-media process. The `cloudforge-clamav:1.5.5-alpine3.24`
tag is for integration convenience only; **pin a reviewed immutable image
digest for a customer release** and verify the scanner detection test
before activating any customer.

See `docs/engineering-file-security.md`. A passing protocol-compatible
mock in CI does not count as a real ClamAV scan.

To start the scanner without FreshClam, add
`-f deploy/onprem/compose.offline-scanner.yaml` after `-f compose.yaml`
and use the commercial profile. Set
`CLOUDFORGE_CLAMAV_MAX_SIGNATURE_AGE_DAYS` to the site's approved maximum
signature age in days. The override requires a preloaded scanner image and
starts clamd against the local signature volume. Combine it with the site's
internal-only network and use `up --no-build --pull never` for the offline
stack. Verify the loaded version with `clamdscan --version` inside the
scanner container and verify CloudForge readiness and EICAR rejection after
each signature transfer. The clamd startup age check runs each time the
container starts. Schedule a separate signature-age alert for long-running
scanners.

For the disconnected deployment configuration, also pass
`-f deploy/onprem/compose.airgap.yaml` after the base Compose file. This
configuration removes host port publication and puts the services on an
internal-only Docker network. Verify and load all three prepared images before running
`up --no-build --pull never`. The air-gap override requires MFA, license enforcement, and malware scanning
through the internal ClamAV service. Provide access through an
approved internal proxy on the same isolated network. The automated smoke
test uses Docker's network isolation and empty project volumes. Verify
physical disconnection, image custody, and internal proxy access on the
target installation.

### Verify a preloaded image bundle

Obtain the image archive, its JSON manifest and the detached signature
from the release distributor. Obtain the trusted Ed25519 public key,
full release commit and manifest SHA-256 through the approved release
channel. Verify the bundle with Python 3 and OpenSSL before loading it.

```sh
python3 deploy/onprem/airgap-image-manifest.py verify \
  cloudforge-images.tar cloudforge-image-manifest.json \
  --commit "$CLOUDFORGE_RELEASE_COMMIT" \
  --manifest-sha256 "$CLOUDFORGE_RELEASE_MANIFEST_SHA256" \
  --signature cloudforge-image-manifest.sig \
  --release-public-key "$CLOUDFORGE_TRUSTED_RELEASE_PUBLIC_KEY"
docker image load -i cloudforge-images.tar
```

The verifier checks the manifest signature and checksum, full archive
checksum, image configuration digests and Linux amd64 platform. Replace a
bundle that fails verification before attempting installation. For an
approved deployment on another architecture, use its matching bundle
and specify the platform.

To assemble a candidate bundle on a release build host, check out the
exact candidate and pass its commit and package version when building the
application image:

```sh
commit=$(git rev-parse HEAD)
version=$(node -p 'require("./package.json").version')
docker compose build --build-arg "CLOUDFORGE_SOURCE_COMMIT=$commit" \
  --build-arg "CLOUDFORGE_PACKAGE_VERSION=$version" cloudforge-migrate
docker image save -o cloudforge-images.tar cloudforge-onprem:local \
  cloudforge-postgres:18.7-alpine3.24 cloudforge-clamav:1.5.5-alpine3.24
python3 deploy/onprem/airgap-image-manifest.py create \
  cloudforge-images.tar cloudforge-image-manifest.json \
  --commit "$commit" --version "$version"
```

The manifest command prints the SHA-256 to include in the release record.
Package the matching Compose override, installer and administrator
documentation from the same commit.

For a commercial handoff, have the designated signer create a detached
signature over the verified image manifest with the approved release key.
Use the Ed25519 release key kept in the approved signing environment.
Keep its private key separate from the installation package and the
offline license-signing keys.

```sh
openssl pkeyutl -sign -rawin -inkey "$CLOUDFORGE_RELEASE_SIGNING_KEY" \
  -in cloudforge-image-manifest.json -out cloudforge-image-manifest.sig
```

Include the detached signature with the archive and publish the approved
commit and manifest checksum through the release channel.

The exact-candidate CI artifacts include CycloneDX inventories for the
application and gateway lockfiles, plus separate inventories for the
three preloaded images. The image inventory includes the matching image
manifest. Each artifact contains `SHA256SUMS`. Check these files before
submitting the package for review. CI signs only its disposable verification
fixture. Commercial signatures come from the designated signer.

## Encrypted customer backups and isolated restoration

CloudForge provides two host-side scripts using the standardized open-source
`age` encryption format. The archive is encrypted *as PostgreSQL streams it*;
the host never writes the plaintext database dump to disk.

Generate and protect the private `age` X25519 identity **on a separate trusted
recovery system**. Give the CloudForge backup host only the *public recipient*
string beginning `age1`. Store the private identity offline under a documented
two-person emergency recovery policy.

With age 1.4, select the supported X25519 format explicitly on the recovery host.
The default identity format in age 1.4 is a hybrid recipient that the backup
script rejects. Older releases that default to X25519 use the same command
without `-pq=false`.

```sh
umask 077
age-keygen -pq=false -o /secure/offline/age-recovery-identity.txt
age-keygen -y /secure/offline/age-recovery-identity.txt
```

On the Docker host with the `age` command installed:

```sh
export CLOUDFORGE_BACKUP_RECIPIENT='age1...public-recipient-from-recovery-system'
export CLOUDFORGE_BACKUP_DIR='/backups/cloudforge'
bash deploy/onprem/backup-encrypted.sh
```

Move each encrypted backup and its adjacent `.sha256` file to protected,
access-controlled off-host storage. Preserve the pair during transfer and
enforce retention and integrity verification. Keep public license keys, signed
licenses, database configuration, scanner signatures, and the customer's
encrypted MFA secret key with the disaster-recovery inventory.

For a dedicated recovery drill on the recovery host where the private age
identity is authorized:

```sh
bash deploy/onprem/restore-encrypted.sh \
  /backups/cloudforge/example.pgdump.age \
  cloudforge_restore_drill1 \
  /secure/offline/age-recovery-identity.txt
```

Restore checks a supplied sidecar and authenticates the complete age archive
before creating the **new** `cloudforge_restore_*` database. This preflight
also covers older archives without a sidecar. The restore then streams a
second decryption directly to PostgreSQL. Verify recovered inventory,
organization IDs, audit events, engineering SHA-256 values, approved revision
downloads, signed licenses, MFA logins, and end-to-end user workflows.
The restore script invalidates the recovered database's existing sessions,
unused invitations, password recovery links and disconnected recovery
approvals. Sign in again and issue new invitations or recovery links when
needed. Before promoting the database, reconcile staff and customer grants,
revocations, and any recovery credentials issued or used after the backup
was taken.
Reapply the restricted application grants to the chosen recovery database
with `docker compose run --rm --no-deps --pull never -e DB_NAME=cloudforge_restore_drill1 cloudforge-migrate`
when rehearsing the candidate against the restored schema. Review the
candidate's migration compatibility before applying it to a rollback snapshot.

Only an authorized, documented customer disaster-recovery process may
promote the recovered database.

`age` decryption requires the matching private identity. Losing that identity
makes encrypted backups unrecoverable, so regularly validate key custody and
run a separate real-site restoration drill. GitHub CI also performs a disposable
encrypted backup and restore, but it is not a substitute for such a drill.

## Air-gapped installation

Compose builds the patched PostgreSQL image for fresh installations. It uses
the fixed local name `cloudforge-postgres:18.7-alpine3.24` and does not pull
a database image. The image checks that an initialized data directory was
created by this storage profile before starting PostgreSQL.

Existing unmarked clusters, including Debian installations and earlier Alpine
development fixtures, require a validated logical backup restored into a fresh,
separate volume. Preserve the original volume and deployment files. Rehearse
the move in isolation with the actual database roles, collations, extensions
and application checks before scheduling an authorized customer cutover.

On the connected packaging host, assemble the image bundle and record its
checksum and image IDs with the release bill of materials.

```sh
APP_ORIGIN=http://localhost:3000 docker compose build
APP_ORIGIN=http://localhost:3000 docker compose --profile commercial build clamav
docker image inspect --format '{{.Id}} {{json .RepoDigests}}' \
  cloudforge-onprem:local cloudforge-postgres:18.7-alpine3.24 cloudforge-clamav:1.5.5-alpine3.24
docker image save -o cloudforge-images.tar \
  cloudforge-onprem:local cloudforge-postgres:18.7-alpine3.24 cloudforge-clamav:1.5.5-alpine3.24
sha256sum cloudforge-images.tar > cloudforge-images.tar.sha256
```

Transfer the archive and trusted checksum record on approved media. Verify
the checksum before loading, then compare the imported image IDs to the
release bill of materials. Set the scanner signature age limit to the
site's approved policy and export `CLOUDFORGE_CLAMAV_MAX_SIGNATURE_AGE_DAYS`
before starting Compose.

```sh
sha256sum -c cloudforge-images.tar.sha256
docker image load -i cloudforge-images.tar
APP_ORIGIN=https://cloudforge.internal.example \
  docker compose -f compose.yaml -f deploy/onprem/compose.airgap.yaml \
  -f deploy/onprem/compose.offline-scanner.yaml --profile commercial up -d --no-build --pull never
```

Application migrations and license signature verification do not need an online
license service. If outbound networking is prohibited, enforce that requirement
at the physical firewall/host network policy. Merely being called "air-gapped"
or running Docker does not guarantee physical isolation.

## Per-organization offline licenses

The owner-side script `scripts/issue-license.mjs` signs an organization's
license on a **separate secured vendor machine** using a private Ed25519 key.
The customer receives only a signed JSON license and its public verification
key. An authorized platform owner installs the JSON on the target instance.

The air-gap configuration enables the offline license clock check. PostgreSQL
records the latest observed UTC time independently of business transactions.
The check survives application restart and keeps license decisions from moving
back with the system clock. A rollback greater than two seconds makes the
installation unready and returns `LICENSE_CLOCK_ROLLBACK` on licensed
operations. The app role can read the checkpoint and request observations.
Its database permissions prevent direct checkpoint edits.

If this happens, check the database host's UTC time against the site's
approved trusted clock and correct the host time. Confirm readiness and open
the license panel before returning to service. Retain the checkpoint in
encrypted backups. Full machine or database snapshot restoration requires a
trusted site time source and a recovery check against the most recent trusted
time. Physical clock, host and recovery procedures require site qualification.

## Backup and recovery requirements

- Back up PostgreSQL with an authenticated, encrypted, access-controlled
  mechanism (consistent logical or physical backups), retain off-host copies,
  and regularly perform a restore to a separate recovery environment.
- Validate the restored organization IDs, engineer programs, file hashes,
  revision approvals, inventory movements and audit history before relying on it.
- Back up configuration, public verification key, signed licenses and documented
  database schema version. Keep private signing keys off customer installations.
- Always validate migrations in staging; take a tested backup immediately before
  upgrading a customer site. Roll forward safely or restore the previous state;
  do not blindly reverse schema changes or delete industrial records.
- Document recovery time objectives, update windows, support access, incident
  response, retention, account recovery and key rotation per customer.

## Automated recovery smoke test

GitHub CI now builds the on-premises stack, creates the first admin account,
adds sample inventory and an opaque PLC binary revision, takes a disposable
PostgreSQL custom-format dump, and restores into a **different temporary
database**. It verifies original migration versions, the inventory record,
and the exact PLC binary bytes after restoration. Both databases are destroyed
by the CI job. This test never reads production credentials or real customer
records.

This validates schema/data round-trip functionality only. **It does not make
unencrypted production dumps acceptable** or prove disaster recovery readiness.
Customer installations must use individually protected encrypted backups,
retention and off-site copies governed by site policy; regularly conduct
separate restore exercises, verify app login and engineering file checksums,
and record recovery time and recovery point objectives. Keep signing keys
outside the customer server and back up the public verification key and
license information required for a restored installation.

## Blocking work before commercial customers

- Strict cloud multi-organization isolation across **all** endpoints and links,
  including cross-tenant negative tests and least-privilege database roles.
- Per-organization server-side license enforcement on every enabled module,
  expiration/suspension policies, seat accounting and recovery/export.
- Customer onboarding, invitations, organization management, secure roles and
  active-organization switching with full module coverage.
- MFA, secure account recovery, secret rotation, database isolation and
  file security controls.
- Complete accepted PLC/HMI, electrical and mechanical schematics upload workflows,
  including size/format policies, malware controls and persistent storage strategy.
- Tested container builds, unattended restart, resource/volume handling,
  encrypted backup/restore, and offline upgrade/rollback exercises.

These are release gates, not optional improvements.

### Managed offline signature transfer

On a trusted connected preparation machine, produce an uncompressed ZIP with
exactly one vendor-signed file for each of `main`, `daily`, and `bytecode`
(`.cvd` or `.cld`) and a `manifest.json` object mapping each filename to
its lowercase SHA-256. Record the SHA-256 of the completed ZIP in the site's
approved independent digest channel. Restrict access to the database
directory and keep the prior approved transfer media according to site policy.

On the disconnected Docker host with Python 3.11 or newer, run:

```sh
python3 deploy/onprem/import-clamav-signatures.py archive.zip APPROVED_SHA256 \
  /srv/cloudforge-signatures PRELOADED_CLAMAV_IMAGE_DIGEST --max-age-days 30
```

The importer records a JSON outcome, verifies the archive and file digests,
and runs vendor signature, age, and clean-file checks in preloaded ClamAV with
`--network none --pull never`. It publishes `current` only after validation.
Failed imports preserve the current target. Interrupted imports before
publication can be retried. Keep the management directory on one local
filesystem and budget space for the private archive, staging files, and
retained generations.

Set `CLOUDFORGE_CLAMAV_DATABASE_DIR=/srv/cloudforge-signatures/current` and
append `-f deploy/onprem/compose.managed-signatures.yaml` after the offline
scanner override. Recreate the scanner with `--force-recreate --no-build
--pull never` after a successful import so Docker resolves the new bind
source. The volume is read-only and refuses to create a missing directory.
Check `clamdscan --version`, readiness, and clean/EICAR fixture behavior.
If a generation later fails scanner startup, re-import the last approved
archive and recreate the container. Signature age restrictions still apply.
No generation is pruned automatically.

### Encrypted backup retention

Configure the site scheduler to run the encrypted backup at its approved
cadence. Run retention separately as the backup-directory operator. Use
a protected directory writable only by the backup operator and its
scheduler. Start with a dry run using the approved age and minimum count:

    python3 deploy/onprem/prune-encrypted-backups.py /backups/cloudforge --max-age-days 30 --keep-at-least 7

The values above are examples. Review the listed pairs before adding
`--apply` to an approved cleanup job. The command considers only named,
regular CloudForge backup pairs with matching ciphertext checksums. It
keeps the newest minimum count, skips corrupt and incomplete pairs, and
does not follow symbolic links. Retain independent off-host recovery
points and perform periodic authenticated restores. The retention checksum
does not verify possession of the recovery identity or restore viability.

### Host-scheduled encrypted backup

Deploy the scheduled command through the customer's existing host timer or
cron from the repository's Compose working directory:

    bash deploy/onprem/scheduled-backup.sh

Load the existing backup settings and set `CLOUDFORGE_BACKUP_MAX_AGE_DAYS`
and `CLOUDFORGE_BACKUP_KEEP_AT_LEAST` from the approved site policy. Set
`CLOUDFORGE_BACKUP_RETENTION_APPLY=true` only after reviewing the dry-run
output. Optional `CLOUDFORGE_BACKUP_ATTEMPTS` and
`CLOUDFORGE_BACKUP_RETRY_SECONDS` bound recovery from a transient job failure.
Allow for runtime and retry delays when setting an external scheduler timeout.
A lock in the protected directory suppresses simultaneous invocations.
Retention runs only after a successful encrypted backup.

For a customer-managed alert relay, configure an HTTPS
`CLOUDFORGE_BACKUP_ALERT_URL` and a protected
`CLOUDFORGE_BACKUP_ALERT_KEY_FILE`. The relay receives only an event ID,
category, state and severity. It must authenticate the bearer key and
deduplicate the idempotency key. The scheduler stores the last delivered
state and pending ID in the protected backup directory, retries delivery
with the same ID, suppresses repeat notifications for the same delivered
state, and sends a recovery event after a delivered failure. Configure
notification routing, escalation and retention on the customer relay.
The loopback test switch is reserved for isolated test receivers.

Schedule the command and test retained archive restoration under the
customer's approved cadence and key-custody procedure before acceptance.
