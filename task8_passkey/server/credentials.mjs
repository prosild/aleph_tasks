import {
    generateAuthenticationOptions,
    generateRegistrationOptions,
    verifyAuthenticationResponse,
    verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { CHALLENGE_SECONDS, randomToken, SESSION_SECONDS, tokenHash } from './config.mjs';
import { first, lockAccount } from './database.mjs';

export class RequestError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

export function unauthorized() {
    return new RequestError(401, 'UNAUTHENTICATED', '인증이 필요합니다.');
}

function invalidFlow() {
    return new RequestError(400, 'INVALID_FLOW', '인증 요청이 만료되었거나 이미 사용됐습니다.');
}

function invalidPasskey() {
    return new RequestError(401, 'INVALID_PASSKEY', '패스키를 확인할 수 없습니다.');
}

function account(row) {
    return { id: row.account_id, displayName: row.display_name };
}

function passkey(row) {
    return { id: row.id, name: row.name, createdAt: new Date(row.created_at).toISOString() };
}

export async function findSession(db, sessionHash) {
    if (!sessionHash) return undefined;
    return first(db,
        `SELECT s.account_id, s.credential_id, a.display_name
         FROM t08_private.sessions s
         JOIN t08_private.accounts a ON a.id = s.account_id
         WHERE s.token_hash = $1 AND s.expires_at > clock_timestamp()`,
        [sessionHash]);
}

export async function requireSession(db, sessionHash) {
    const session = await findSession(db, sessionHash);
    if (!session) throw unauthorized();
    return session;
}

async function saveChallenge(db, options, purpose, { accountId, sessionHash, inviteHash, name } = {}) {
    await db.query('DELETE FROM t08_private.challenges WHERE expires_at <= clock_timestamp()');
    const flowId = randomToken();
    await db.query(
        `INSERT INTO t08_private.challenges
            (flow_hash, purpose, challenge, expires_at, account_id, session_hash, invite_hash, passkey_name)
         VALUES ($1, $2, $3, clock_timestamp() + $4 * interval '1 second', $5, $6, $7, $8)`,
        [tokenHash(flowId), purpose, options.challenge, CHALLENGE_SECONDS,
            accountId ?? null, sessionHash ?? null, inviteHash ?? null, name ?? null]);
    return { flowId, options };
}

async function takeChallenge(db, purpose, flowId, sessionHash) {
    // The delete commits before verification so failed and concurrent attempts cannot reuse a challenge.
    const flow = await first(db,
        `DELETE FROM t08_private.challenges
         WHERE flow_hash = $1 AND purpose = $2 AND expires_at > clock_timestamp()
           AND (session_hash IS NULL OR session_hash = $3)
         RETURNING challenge, account_id, session_hash, invite_hash, passkey_name`,
        [tokenHash(flowId), purpose, sessionHash ?? null]);
    if (!flow) throw invalidFlow();
    return flow;
}

async function findInvite(db, inviteHash) {
    return first(db,
        `SELECT i.account_id, a.display_name
         FROM t08_private.invites i
         JOIN t08_private.accounts a ON a.id = i.account_id
         WHERE i.token_hash = $1 AND i.expires_at > clock_timestamp()
           AND NOT EXISTS (SELECT 1 FROM t08_private.passkeys k WHERE k.account_id = i.account_id)`,
        [inviteHash]);
}

export async function registrationOptions(db, config, name, inviteHash, sessionHash) {
    const owner = inviteHash
        ? await findInvite(db, inviteHash)
        : await findSession(db, sessionHash);
    if (!owner) throw unauthorized();

    const { rows } = await db.query(
        'SELECT id, transports FROM t08_private.passkeys WHERE account_id = $1', [owner.account_id]);
    const options = await generateRegistrationOptions({
        rpName: config.rpName,
        rpID: config.rpID,
        userID: Buffer.from(owner.account_id),
        userName: owner.account_id,
        userDisplayName: owner.display_name,
        timeout: CHALLENGE_SECONDS * 1000,
        attestationType: 'none',
        excludeCredentials: rows,
        authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
    });
    return saveChallenge(db, options, 'register', {
        accountId: owner.account_id,
        sessionHash: inviteHash ? null : sessionHash,
        inviteHash,
        name,
    });
}

export async function verifyRegistration(db, config, flowId, response, sessionHash) {
    const flow = await takeChallenge(db, 'register', flowId, sessionHash);
    const result = await verifyRegistrationResponse({
        response,
        expectedChallenge: flow.challenge,
        expectedOrigin: config.origin,
        expectedRPID: config.rpID,
        requireUserVerification: true,
    }).catch(() => { throw invalidPasskey(); });
    if (!result.verified) throw invalidPasskey();

    const { credential, credentialDeviceType, credentialBackedUp } = result.registrationInfo;
    return db.transaction(async tx => {
        await lockAccount(tx, flow.account_id);
        if (flow.invite_hash) {
            const consumed = await first(tx,
                `DELETE FROM t08_private.invites i
                 WHERE i.token_hash = $1 AND i.account_id = $2 AND i.expires_at > clock_timestamp()
                   AND NOT EXISTS (SELECT 1 FROM t08_private.passkeys k WHERE k.account_id = i.account_id)
                 RETURNING account_id`, [flow.invite_hash, flow.account_id]);
            if (!consumed) throw unauthorized();
        } else if ((await requireSession(tx, sessionHash)).account_id !== flow.account_id) {
            throw unauthorized();
        }

        const saved = await first(tx,
            `INSERT INTO t08_private.passkeys
                (id, account_id, public_key, counter, transports, device_type, backed_up, name)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             ON CONFLICT (id) DO NOTHING
             RETURNING id, name, created_at`,
            [credential.id, flow.account_id, Buffer.from(credential.publicKey), credential.counter,
                JSON.stringify(credential.transports ?? []), credentialDeviceType, credentialBackedUp,
                flow.passkey_name]);
        if (!saved) throw new RequestError(409, 'PASSKEY_EXISTS', '이미 등록된 패스키입니다.');
        return { passkey: passkey(saved) };
    });
}

export async function loginOptions(db, config, sessionHash) {
    const session = await findSession(db, sessionHash);
    const options = await generateAuthenticationOptions({
        rpID: config.rpID,
        timeout: CHALLENGE_SECONDS * 1000,
        userVerification: 'required',
    });
    return saveChallenge(db, options, 'login', session && { accountId: session.account_id, sessionHash });
}

export async function verifyLogin(db, config, flowId, response, sessionHash) {
    const flow = await takeChallenge(db, 'login', flowId, sessionHash);
    const identity = await first(db,
        'SELECT account_id FROM t08_private.passkeys WHERE id = $1', [response.id]);
    if (!identity || (flow.account_id && flow.account_id !== identity.account_id)) throw invalidPasskey();

    await db.query('DELETE FROM t08_private.sessions WHERE expires_at <= clock_timestamp()');
    return db.transaction(async tx => {
        await lockAccount(tx, identity.account_id);
        const key = await first(tx,
            `SELECT k.*, a.display_name
             FROM t08_private.passkeys k
             JOIN t08_private.accounts a ON a.id = k.account_id
             WHERE k.id = $1 AND k.account_id = $2`, [response.id, identity.account_id]);
        if (!key || response.response?.userHandle !== Buffer.from(identity.account_id).toString('base64url')) {
            throw invalidPasskey();
        }
        if (flow.session_hash) await requireSession(tx, flow.session_hash);

        const result = await verifyAuthenticationResponse({
            response,
            expectedChallenge: flow.challenge,
            expectedOrigin: config.origin,
            expectedRPID: config.rpID,
            credential: {
                id: key.id,
                publicKey: new Uint8Array(key.public_key),
                counter: Number(key.counter),
                transports: key.transports,
            },
            requireUserVerification: true,
        }).catch(() => { throw invalidPasskey(); });
        if (!result.verified) throw invalidPasskey();

        const { newCounter, credentialDeviceType, credentialBackedUp } = result.authenticationInfo;
        await tx.query(
            `UPDATE t08_private.passkeys SET counter = $1, device_type = $2, backed_up = $3
             WHERE id = $4 AND account_id = $5`,
            [newCounter, credentialDeviceType, credentialBackedUp, key.id, key.account_id]);
        if (flow.session_hash) {
            await tx.query('DELETE FROM t08_private.sessions WHERE token_hash = $1', [flow.session_hash]);
        }
        const token = randomToken();
        await tx.query(
            `INSERT INTO t08_private.sessions (token_hash, account_id, credential_id, expires_at)
             VALUES ($1, $2, $3, clock_timestamp() + $4 * interval '1 second')`,
            [tokenHash(token), key.account_id, key.id, SESSION_SECONDS]);
        return { account: account(key), token };
    });
}

export async function sessionStatus(db, sessionHash) {
    const session = await findSession(db, sessionHash);
    return { authenticated: Boolean(session), account: session ? account(session) : null };
}

export async function logout(db, sessionHash) {
    const session = await findSession(db, sessionHash);
    if (!session) return;

    await db.transaction(async tx => {
        await lockAccount(tx, session.account_id);
        await tx.query(
            'DELETE FROM t08_private.sessions WHERE token_hash = $1 AND account_id = $2',
            [sessionHash, session.account_id]);
    });
}

export async function listPasskeys(db, sessionHash) {
    const session = await requireSession(db, sessionHash);
    const { rows } = await db.query(
        `SELECT id, name, created_at FROM t08_private.passkeys
         WHERE account_id = $1 ORDER BY created_at, id`, [session.account_id]);
    return { passkeys: rows.map(passkey) };
}

export async function deletePasskey(db, sessionHash, id) {
    const session = await requireSession(db, sessionHash);
    return db.transaction(async tx => {
        await lockAccount(tx, session.account_id);
        const active = await requireSession(tx, sessionHash);
        const found = await first(tx,
            'SELECT id FROM t08_private.passkeys WHERE id = $1 AND account_id = $2',
            [id, active.account_id]);
        if (!found) throw new RequestError(404, 'PASSKEY_NOT_FOUND', '패스키를 찾을 수 없습니다.');
        const { count } = await first(tx,
            'SELECT COUNT(*) AS count FROM t08_private.passkeys WHERE account_id = $1', [active.account_id]);
        if (Number(count) <= 1) {
            throw new RequestError(409, 'LAST_PASSKEY', '마지막 패스키는 삭제할 수 없습니다.');
        }
        // The credential foreign key cascades to every session created with the deleted key.
        await tx.query('DELETE FROM t08_private.passkeys WHERE id = $1 AND account_id = $2', [id, active.account_id]);
        return active.credential_id === id;
    });
}
