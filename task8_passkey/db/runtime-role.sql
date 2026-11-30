-- Apply as the schema owner. Provision the distinct login role's password separately.
BEGIN;

CREATE ROLE t08_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
GRANT USAGE ON SCHEMA t08_private TO t08_app;
GRANT SELECT ON t08_private.accounts, t08_private.materials TO t08_app;
GRANT SELECT, INSERT, DELETE ON t08_private.passkeys, t08_private.sessions, t08_private.challenges TO t08_app;
GRANT UPDATE (counter, device_type, backed_up) ON t08_private.passkeys TO t08_app;
GRANT SELECT, DELETE ON t08_private.invites TO t08_app;

-- The server authenticates sessions and scopes every application query to its owner.
-- Policies give the sole runtime role the minimum table access needed by those queries.
CREATE POLICY accounts_app_read ON t08_private.accounts FOR SELECT TO t08_app USING (true);
CREATE POLICY materials_app_read ON t08_private.materials FOR SELECT TO t08_app USING (true);
CREATE POLICY passkeys_app ON t08_private.passkeys TO t08_app USING (true) WITH CHECK (true);
CREATE POLICY sessions_app ON t08_private.sessions TO t08_app USING (true) WITH CHECK (true);
CREATE POLICY invites_app_read ON t08_private.invites FOR SELECT TO t08_app USING (true);
CREATE POLICY invites_app_delete ON t08_private.invites FOR DELETE TO t08_app USING (true);
CREATE POLICY challenges_app ON t08_private.challenges TO t08_app USING (true) WITH CHECK (true);

COMMIT;
