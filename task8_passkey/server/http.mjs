import { SESSION_SECONDS, tokenHash } from './config.mjs';
import {
    RequestError, unauthorized, registrationOptions, verifyRegistration, loginOptions, verifyLogin,
    sessionStatus, logout, listPasskeys, deletePasskey,
} from './credentials.mjs';
import { getMaterial, listMaterials } from './materials.mjs';

const MAX_BODY_BYTES = 64 * 1024;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function badRequest() {
    return new RequestError(400, 'INVALID_REQUEST', '요청 형식을 확인해 주세요.');
}

function json(res, status, body) {
    res.statusCode = status;
    res.end(JSON.stringify(body));
}

function sessionHash(req, cookieName) {
    const cookie = req.headers.cookie?.split(';').map(part => part.trim())
        .find(part => part.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
    return TOKEN_PATTERN.test(cookie ?? '') ? tokenHash(cookie) : undefined;
}

function setSessionCookie(res, config, token = '') {
    const attributes = [
        config.cookieName + '=' + token,
        'Path=/',
        'HttpOnly',
        'SameSite=Strict',
        'Max-Age=' + (token ? SESSION_SECONDS : 0),
    ];
    if (config.secure) attributes.push('Secure');
    res.setHeader('Set-Cookie', attributes.join('; '));
}

async function readBody(req, origin) {
    if (req.headers.origin !== origin) {
        throw new RequestError(403, 'INVALID_ORIGIN', '허용된 출처에서 요청해 주세요.');
    }
    if (!/^application\/json\s*(?:;|$)/i.test(req.headers['content-type'] ?? '')) {
        throw new RequestError(415, 'UNSUPPORTED_MEDIA_TYPE', 'JSON 요청이 필요합니다.');
    }

    const tooLarge = new RequestError(413, 'REQUEST_TOO_LARGE', '요청 크기가 너무 큽니다.');
    if (Number(req.headers['content-length']) > MAX_BODY_BYTES) throw tooLarge;
    let body;
    try {
        body = req.body;
    } catch {
        throw badRequest();
    }
    if (body === undefined) {
        const chunks = [];
        let size = 0;
        for await (const chunk of req.iterator({ destroyOnReturn: false })) {
            size += chunk.length;
            if (size > MAX_BODY_BYTES) {
                req.resume();
                throw tooLarge;
            }
            chunks.push(chunk);
        }
        body = Buffer.concat(chunks);
    }
    try {
        if (typeof body === 'string' || Buffer.isBuffer(body)) {
            if (Buffer.byteLength(body) > MAX_BODY_BYTES) throw tooLarge;
            body = JSON.parse(body);
        } else if (Buffer.byteLength(JSON.stringify(body)) > MAX_BODY_BYTES) {
            throw tooLarge;
        }
    } catch (error) {
        if (error === tooLarge) throw error;
        throw badRequest();
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest();
    return body;
}

function verificationInput(body) {
    const { flowId, response } = body;
    if (typeof flowId !== 'string' || !TOKEN_PATTERN.test(flowId) ||
        !response || typeof response !== 'object' || typeof response.id !== 'string' ||
        !/^[A-Za-z0-9_-]{1,1364}$/.test(response.id) || response.id !== response.rawId) {
        throw badRequest();
    }
    return [flowId, response];
}

const getActions = new Set(['session', 'passkeys', 'materials', 'material']);
const postActions = new Set([
    'register-options', 'register-verify', 'login-options', 'login-verify', 'logout', 'delete-passkey',
]);

export function createHandler(db, config) {
    return async (req, res) => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');

        try {
            const url = new URL(req.url, config.origin);
            const action = url.searchParams.get('action');
            if (!getActions.has(action) && !postActions.has(action)) {
                throw new RequestError(404, 'NOT_FOUND', '요청을 찾을 수 없습니다.');
            }
            const method = postActions.has(action) ? 'POST' : 'GET';
            if (req.method !== method) {
                res.setHeader('Allow', method);
                throw new RequestError(405, 'METHOD_NOT_ALLOWED', '허용되지 않은 요청 방식입니다.');
            }
            const hash = sessionHash(req, config.cookieName);
            const body = method === 'POST' ? await readBody(req, config.origin) : undefined;

            let result;
            switch (action) {
                case 'session':
                    result = await sessionStatus(db, hash);
                    break;
                case 'register-options': {
                    const name = typeof body.name === 'string' ? body.name.trim() : '';
                    if (!name || Array.from(name).length > 64 || /\p{Cc}/u.test(name)) throw badRequest();
                    if ('inviteToken' in body &&
                        (typeof body.inviteToken !== 'string' || !TOKEN_PATTERN.test(body.inviteToken))) {
                        throw unauthorized();
                    }
                    const inviteHash = body.inviteToken ? tokenHash(body.inviteToken) : undefined;
                    result = await registrationOptions(db, config, name, inviteHash, hash);
                    break;
                }
                case 'register-verify':
                    result = await verifyRegistration(db, config, ...verificationInput(body), hash);
                    break;
                case 'login-options':
                    result = await loginOptions(db, config, hash);
                    break;
                case 'login-verify': {
                    const { token, account } = await verifyLogin(db, config, ...verificationInput(body), hash);
                    setSessionCookie(res, config, token);
                    result = { account };
                    break;
                }
                case 'logout':
                    await logout(db, hash);
                    setSessionCookie(res, config);
                    result = { ok: true };
                    break;
                case 'passkeys':
                    result = await listPasskeys(db, hash);
                    break;
                case 'delete-passkey': {
                    if (typeof body.id !== 'string' || !/^[A-Za-z0-9_-]{1,1364}$/.test(body.id)) throw badRequest();
                    const endedSession = await deletePasskey(db, hash, body.id);
                    if (endedSession) setSessionCookie(res, config);
                    result = { ok: true };
                    break;
                }
                case 'materials':
                    result = await listMaterials(db, hash);
                    break;
                case 'material':
                    result = await getMaterial(db, hash, url.searchParams.get('id'));
                    break;
            }
            json(res, 200, result);
        } catch (error) {
            if (error instanceof RequestError) {
                json(res, error.status, { error: { code: error.code, message: error.message } });
                return;
            }
            internalFailure(res);
        }
    };
}

export function internalFailure(res) {
    console.error('T08 API internal error');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    json(res, 500, { error: { code: 'INTERNAL_ERROR', message: '잠시 후 다시 시도해 주세요.' } });
}
