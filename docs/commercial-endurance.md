# PostgreSQL 18.7 endurance qualification

The dedicated GitHub workflow runs on the explicit
`qualification/cloudforge-endurance` ref in the public CloudForge repository.
A release engineer starts it by pushing the reviewed candidate SHA to that
ref without force. Ordinary PR CI does not start an endurance run. Use the
standard public Linux runner, with a 150-minute job limit.

The job builds the exact SHA, starts the candidate PostgreSQL 18.7 image,
checks post-build disk space, and performs a 30-second HTTP pilot. The measured
run uses a fresh database schema, two signed synthetic licenses, the restricted
application role, and 50 clients. It warms up for a minute, runs for two measured
one-hour windows with prepared PostgreSQL reads enabled, and restarts the
standalone application between windows.
The restart time is recorded separately. A 2 GiB free-disk floor ends the run
early with a failure result.

Inventory receipts are bounded to one successful receipt per tenant per
15 seconds. The workload also checks duplicate rejection, unauthorized tenant
switch rejection, project and inventory isolation, and maintenance scheduling.
It reads purchasing, engineering documents, production resources, service,
reporting, administration options and session tenant selection. Each write
cycle also checks the licensed Field Service status report. The reconciliation
matches the report audit receipts, stock, movements, CRM activity, controlled
maintenance intake, and exactly one scheduled work order per synthetic plan.

The artifact retains application logs, response latency and throughput,
reconciliation, PostgreSQL connections and lock waits, database and WAL bytes,
disk measurements, application CPU and RSS, and pool acquisition latency.
The probe is loaded only in the disposable standalone application. The test
uses the existing guarded database setup. A refused diagnostic or incomplete
window fails the run. Neither the pilot nor a partial run qualifies as two
hours or establishes production capacity.

The separate `qualification/cloudforge-capacity` ref runs the same mixed
workload in 30-second windows at 50, 100 and 200 clients. It repeats each
concurrency with prepared reads enabled and the same ten-connection pool.
The default, alternate pool size and two-replica measurements retain their
own evidence. Compare latency and reconciliation within the tested profile
and hardware. The capacity and endurance workflows share one runner queue.

For local development, set the test database URL to a fresh guarded test
database with PostgreSQL 18.7. Build the standalone app and copy its static and
public assets as shown in the workflow. Select the single endurance test in
the integration suite. Set `CLOUDFORGE_ENDURANCE_PILOT=true` and a duration
between 10 and 120 seconds for a pilot. Set a separate evidence directory.
The longer workflow additionally requires at least 6 GiB free after build.

The current workload covers bounded inventory writes and maintenance
scheduling alongside reads from other modules. Gateway ingestion, deliberate
database outage during load and production-equivalent topology require
separate qualification.
