-- Recovery addresses are enrolled only after a separate identity check.
CREATE TABLE auth_recovery_recipients (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  verified_email text NOT NULL CHECK (length(verified_email) BETWEEN 1 AND 254),
  verified_at timestamptz NOT NULL DEFAULT now(),
  local_approval_expires_at timestamptz
);

CREATE TABLE auth_password_recovery (
  user_id uuid PRIMARY KEY REFERENCES auth_recovery_recipients(user_id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  session_epoch integer NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);

CREATE TABLE auth_recovery_budget (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  window_started_at timestamptz NOT NULL,
  requests integer NOT NULL CHECK (requests BETWEEN 1 AND 60)
);

-- Recovery events are system events targeted at an account, with no signed-in actor.
ALTER TABLE audit_events DROP CONSTRAINT audit_events_actor_target_check;
ALTER TABLE audit_events ADD CONSTRAINT audit_events_actor_target_check CHECK (
  (actor_user_id IS NOT NULL AND gateway_actor_id IS NULL AND entity_id IS NOT NULL)
  OR (actor_user_id IS NULL AND gateway_actor_id IS NOT NULL AND entity_id IS NOT NULL)
  OR (actor_user_id IS NULL AND gateway_actor_id IS NULL AND entity_id IS NULL
      AND action = 'auth.login_failed' AND entity_type = 'authentication')
  OR (actor_user_id IS NULL AND gateway_actor_id IS NULL AND entity_id IS NOT NULL
      AND organization_id IS NOT NULL AND entity_type = 'user'
      AND action IN ('auth.password_recovery_requested', 'auth.password_recovered'))
);
