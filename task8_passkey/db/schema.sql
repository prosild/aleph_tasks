BEGIN;

CREATE SCHEMA t08_private;
REVOKE ALL ON SCHEMA t08_private FROM PUBLIC;

CREATE TABLE t08_private.accounts (
    id text PRIMARY KEY,
    display_name text NOT NULL
);

CREATE TABLE t08_private.materials (
    id text PRIMARY KEY,
    account_id text NOT NULL REFERENCES t08_private.accounts ON DELETE CASCADE,
    title text NOT NULL,
    body text NOT NULL
);
CREATE INDEX materials_owner_idx ON t08_private.materials (account_id, id);

CREATE TABLE t08_private.passkeys (
    id text PRIMARY KEY,
    account_id text NOT NULL REFERENCES t08_private.accounts ON DELETE CASCADE,
    public_key bytea NOT NULL,
    counter bigint NOT NULL CHECK (counter BETWEEN 0 AND 4294967295),
    transports jsonb NOT NULL,
    device_type text NOT NULL CHECK (device_type IN ('singleDevice', 'multiDevice')),
    backed_up boolean NOT NULL,
    name text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (account_id, id)
);

CREATE TABLE t08_private.sessions (
    token_hash text PRIMARY KEY,
    account_id text NOT NULL,
    credential_id text NOT NULL,
    expires_at timestamptz NOT NULL,
    FOREIGN KEY (account_id, credential_id)
        REFERENCES t08_private.passkeys (account_id, id) ON DELETE CASCADE
);
CREATE INDEX sessions_credential_idx ON t08_private.sessions (account_id, credential_id);
CREATE INDEX sessions_expiry_idx ON t08_private.sessions (expires_at);

CREATE TABLE t08_private.invites (
    token_hash text PRIMARY KEY,
    account_id text UNIQUE NOT NULL REFERENCES t08_private.accounts ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);

CREATE TABLE t08_private.challenges (
    flow_hash text PRIMARY KEY,
    purpose text NOT NULL CHECK (purpose IN ('register', 'login')),
    challenge text NOT NULL,
    expires_at timestamptz NOT NULL,
    account_id text REFERENCES t08_private.accounts ON DELETE CASCADE,
    session_hash text,
    invite_hash text,
    passkey_name text,
    CHECK (
        (purpose = 'register' AND account_id IS NOT NULL AND passkey_name IS NOT NULL
            AND ((session_hash IS NULL) <> (invite_hash IS NULL)))
        OR
        (purpose = 'login' AND ((account_id IS NULL) = (session_hash IS NULL))
            AND invite_hash IS NULL AND passkey_name IS NULL)
    )
);
CREATE INDEX challenges_expiry_idx ON t08_private.challenges (expires_at);

ALTER TABLE t08_private.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE t08_private.materials ENABLE ROW LEVEL SECURITY;
ALTER TABLE t08_private.passkeys ENABLE ROW LEVEL SECURITY;
ALTER TABLE t08_private.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE t08_private.invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE t08_private.challenges ENABLE ROW LEVEL SECURITY;

COMMIT;
