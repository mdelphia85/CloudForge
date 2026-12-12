# Password recovery

Recovery is disabled unless `CLOUDFORGE_PASSWORD_RECOVERY_ENABLED=true`.
Set a canonical HTTPS `APP_ORIGIN`, an HTTPS
`CLOUDFORGE_RECOVERY_DELIVERY_URL`, and a secret
`CLOUDFORGE_RECOVERY_DELIVERY_KEY` of at least 32 characters. The relay must
authenticate the bearer key and deliver only to the recipient in the
message. It returns a 2xx only after accepting the notice. It receives
JSON with `kind` and `recipient`, plus `url` for `password-recovery`.
`password-recovered` reports completion without including a credential.
The relay must avoid logging recovery URL fragments, secrets, or request
bodies. Credentials expire after 20 minutes. The URL fragment is removed
from browser history when the form opens.

The application grants no trust to an account email by itself. On
connected deployments, an authorized operator records the exact verified
email in `auth_recovery_recipients` after independent recipient verification.
When the email changes or verification is withdrawn, remove the matching
enrollment before accepting a replacement. The deployment operator must
select a relay and document the verification and enrollment procedure
before enabling recovery.

On disconnected single-organization deployments, use a local HTTPS relay
and enable `CLOUDFORGE_RECOVERY_LOCAL_APPROVAL_REQUIRED=true`. A customer
operator with authorized database access checks the target identity and
verified local address before approving the request. The operator runs:

    node scripts/approve-local-password-recovery.mjs ACCOUNT_UUID VERIFIED_EMAIL ADMINISTRATOR_UUID

Use only the customer's approved host and database-owner credential. The
administrator UUID must belong to a different active administrator in
the same single organization. The CLI's database credential is the
operator authentication boundary. The UUID is an audit attribution, so
the organization must bind the command invocation to the authenticated
operator through its host access controls. The CLI outputs no recovery
credential. Approval expires after 15 minutes and is consumed on issuance.
A site operator can reapprove if the relay fails, subject to the account
cooldown. Keep receipt, escalation, and identity-proofing procedures in
site policy. Confirm that the target can receive the local relay notice
without relying on a live internet connection.

No recovery request signs a user in, resets MFA, or changes organization
membership. MFA remains required on the next sign-in where enabled. Every
successful password replacement expires all existing sessions.

For an authorized on-premises staging activation, add
`deploy/onprem/compose.password-recovery.yaml` to your Compose file list.
Set the relay URL and host path to a protected key file. The overlay mounts
the bearer key as a Docker secret and defaults to local approval. Ensure
the chosen local relay is reachable on the isolated deployment network.
The standard Compose and air-gap files leave password recovery disabled.
