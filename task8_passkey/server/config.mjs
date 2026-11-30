import { createHash, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';

export const CHALLENGE_SECONDS = 5 * 60;
export const INVITE_SECONDS = 30 * 60;
export const SESSION_SECONDS = 8 * 60 * 60;

export function randomToken() {
    return randomBytes(32).toString('base64url');
}

export function tokenHash(token) {
    return createHash('sha256').update(token).digest('hex');
}

export function appConfig(origin, rpID, { local = false } = {}) {
    const url = new URL(origin);
    const validOrigin = origin === url.origin &&
        (local ? url.protocol === 'http:' && url.hostname === 'localhost' : url.protocol === 'https:');
    if (!validOrigin || !rpID || rpID !== url.hostname || isIP(rpID)) {
        throw new Error('T08_ORIGIN and T08_RP_ID must identify the same valid deployment host.');
    }
    return {
        origin,
        rpID,
        rpName: 'T08 비공개 영역',
        cookieName: local ? 't08_session' : '__Host-t08_session',
        secure: !local,
    };
}
