import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { encodeCBOR } from '@levischuck/tiny-cbor';
import { seedFixtures } from '../scripts/seed.mjs';
import { appConfig, tokenHash } from './config.mjs';
import { createHandler } from './http.mjs';

const toBase64 = value => Buffer.from(value).toString('base64url');
const sha256 = value => createHash('sha256').update(value).digest();

function makeAuthenticator() {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const { x, y } = publicKey.export({ format: 'jwk' });
    const publicKeyCose = Buffer.from(encodeCBOR(new Map([
        [1, 2], [3, -7], [-1, 1], [-2, Buffer.from(x, 'base64url')], [-3, Buffer.from(y, 'base64url')],
    ])));
    const credentialId = randomBytes(32);
    const id = toBase64(credentialId);
    let counter = 0;
    let userHandle;

    function clientData(type, challenge, origin) {
        return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
    }

    function authenticatorData(rpId, flags) {
        const header = Buffer.concat([sha256(rpId), Buffer.alloc(5)]);
        header[32] = flags;
        header.writeUInt32BE(counter, 33);
        return header;
    }

    return {
        id,
        publicKeyCose,
        register(options, origin) {
            userHandle = options.user.id;
            const idSize = Buffer.alloc(2);
            idSize.writeUInt16BE(credentialId.length);
            const authData = Buffer.concat([
                authenticatorData(options.rp.id, 0x45), Buffer.alloc(16), idSize, credentialId, publicKeyCose,
            ]);
            const attestation = encodeCBOR(new Map([
                ['fmt', 'none'], ['attStmt', new Map()], ['authData', authData],
            ]));
            return {
                id, rawId: id, type: 'public-key', clientExtensionResults: {},
                response: {
                    clientDataJSON: toBase64(clientData('webauthn.create', options.challenge, origin)),
                    attestationObject: toBase64(attestation),
                    transports: ['internal'],
                },
            };
        },
        assert(options, origin, { rpId = options.rpId, uv = true, handle = userHandle, badSignature = false } = {}) {
            counter += 1;
            const data = clientData('webauthn.get', options.challenge, origin);
            const authData = authenticatorData(rpId, uv ? 0x05 : 0x01);
            const signature = sign('sha256', Buffer.concat([authData, sha256(data)]), privateKey);
            if (badSignature) signature[signature.length - 1] ^= 1;
            return {
                id, rawId: id, type: 'public-key', clientExtensionResults: {},
                response: {
                    clientDataJSON: toBase64(data),
                    authenticatorData: toBase64(authData),
                    signature: toBase64(signature),
                    userHandle: handle,
                },
            };
        },
    };
}

test('WebAuthn and private material access from isolated accounts', async t => {
    const db = await PGlite.create();
    t.after(() => db.close());
    await db.exec(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../db/runtime-role.sql', import.meta.url), 'utf8'));

    let handler;
    const server = createServer((req, res) => handler(req, res));
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const origin = 'http://localhost:' + server.address().port;
    const config = appConfig(origin, 'localhost', { local: true });
    const [inviteA, inviteB] = await seedFixtures(db, origin);
    const inviteToken = invite => new URL(invite.url).hash.slice('#enroll='.length);
    const tokenA = inviteToken(inviteA);
    const tokenB = inviteToken(inviteB);
    await db.exec('SET ROLE t08_app');
    handler = createHandler(db, config);

    async function http(action, { body, cookie, status = 200, requestOrigin = origin, contentType = 'application/json' } = {}) {
        const headers = cookie ? { cookie } : {};
        if (body !== undefined) Object.assign(headers, { origin: requestOrigin, 'content-type': contentType });
        const response = await fetch(origin + '/api/t08?action=' + action, {
            headers,
            method: body === undefined ? 'GET' : 'POST',
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        const json = await response.json();
        assert.ok([status].flat().includes(response.status), action + ' status ' + response.status + ' ' + (json.error?.code ?? ''));
        assert.equal(response.headers.get('cache-control'), 'no-store');
        const cookieHeader = response.headers.get('set-cookie') ?? '';
        return { json, status: response.status, cookieHeader, cookie: cookieHeader.split(';')[0] };
    }

    async function beginRegistration(name, inviteToken, cookie) {
        const body = { name };
        if (inviteToken) body.inviteToken = inviteToken;
        const { json } = await http('register-options', { body, cookie });
        assert.equal(json.options.authenticatorSelection.userVerification, 'required');
        assert.equal(json.options.authenticatorSelection.residentKey, 'required');
        return json;
    }

    async function login(key, cookie) {
        const { json: flow } = await http('login-options', { body: {}, cookie });
        assert.equal(flow.options.userVerification, 'required');
        assert.ok(!flow.options.allowCredentials?.length);
        const body = { flowId: flow.flowId, response: key.assert(flow.options, origin) };
        const result = await http('login-verify', { body, cookie });
        assert.match(result.cookieHeader.slice(result.cookie.length), /^; Path=\/; HttpOnly; SameSite=Strict; Max-Age=28800$/);
        await http('login-verify', { body, cookie, status: 400 });
        return result;
    }

    let keyA;
    const spareA = makeAuthenticator();
    const keyB = makeAuthenticator();
    let loginA;
    let loginB;

    await t.test('anonymous requests, exact Origin, methods and JSON', async () => {
        assert.deepEqual((await http('session')).json, { authenticated: false, account: null });
        for (const action of ['materials', 'material&id=other', 'passkeys']) await http(action, { status: 401 });
        await http('register-options', { body: { name: '가상' }, status: 401 });
        await http('login-options', { status: 405 });
        await http('login-options', { body: {}, status: 403, requestOrigin: 'http://127.0.0.1:' + server.address().port });
        await http('login-options', { body: {}, status: 415, contentType: 'text/plain' });
        await http('login-options', { body: { excess: 'x'.repeat(65536) }, status: 413 });
        await assert.rejects(db.query("UPDATE t08_private.materials SET title = 'x'"), { code: '42501' });
    });

    await t.test('one initial passkey per invite under concurrent registration', async step => {
        const first = makeAuthenticator();
        const second = makeAuthenticator();
        const flows = await Promise.all([beginRegistration('장치 1', tokenA), beginRegistration('장치 2', tokenA)]);
        assert.notEqual(flows[0].options.challenge, flows[1].options.challenge);
        const before = await db.query('SELECT COUNT(*) AS count FROM t08_private.passkeys WHERE account_id = $1',
            [inviteA.account.id]);
        assert.equal(Number(before.rows[0].count), 0);
        const results = await Promise.all(flows.map((flow, i) => http('register-verify', {
            body: { flowId: flow.flowId, response: [first, second][i].register(flow.options, origin) },
            status: [200, 401],
        })));
        assert.deepEqual(results.map(result => result.status).sort(), [200, 401]);
        keyA = results[0].status === 200 ? first : second;
        const { rows } = await db.query('SELECT public_key, account_id FROM t08_private.passkeys WHERE id = $1', [keyA.id]);
        assert.equal(rows[0].account_id, inviteA.account.id);
        assert.deepEqual(Buffer.from(rows[0].public_key), keyA.publicKeyCose);
        if (process.env.T08_TEST_PUBLIC_KEY === '1') {
            step.diagnostic('Stored fixture COSE public key (base64url) ' + toBase64(rows[0].public_key));
        }
        await http('register-options', { body: { name: '재등록', inviteToken: tokenA }, status: 401 });
        const flow = await beginRegistration('B 장치', tokenB);
        const saved = await http('register-verify', {
            body: { flowId: flow.flowId, response: keyB.register(flow.options, origin) },
        });
        assert.deepEqual(saved.json.passkey, { id: keyB.id, name: 'B 장치', createdAt: new Date(saved.json.passkey.createdAt).toISOString() });
        assert.equal(saved.cookieHeader, '');
    });

    await t.test('fresh challenge, signature, RP, Origin, user verification, replay and expiry', async () => {
        const { json: flow1 } = await http('login-options', { body: {} });
        const { json: flow2 } = await http('login-options', { body: {} });
        assert.notEqual(flow1.options.challenge, flow2.options.challenge);
        await http('register-verify', {
            body: { flowId: flow1.flowId, response: keyA.assert(flow1.options, origin) }, status: 400,
        });
        const body = { flowId: flow1.flowId, response: keyA.assert(flow1.options, origin, { badSignature: true }) };
        await http('login-verify', { body, status: 401 });
        await http('login-verify', { body, status: 400 });
        await db.exec('RESET ROLE');
        await db.query("UPDATE t08_private.challenges SET expires_at = now() - interval '1 second' WHERE flow_hash = $1",
            [tokenHash(flow2.flowId)]);
        await db.exec('SET ROLE t08_app');
        await http('login-verify', {
            body: { flowId: flow2.flowId, response: keyA.assert(flow2.options, origin) }, status: 400,
        });

        for (const [authOrigin, options] of [
            ['https://wrong.example', {}],
            [origin, { rpId: 'wrong.example' }],
            [origin, { uv: false }],
            [origin, { handle: toBase64(inviteB.account.id) }],
        ]) {
            const { json: flow } = await http('login-options', { body: {} });
            await http('login-verify', {
                body: { flowId: flow.flowId, response: keyA.assert(flow.options, authOrigin, options) }, status: 401,
            });
        }

        const { json: flow } = await http('login-options', { body: {} });
        const loginBody = { flowId: flow.flowId, response: keyA.assert(flow.options, origin) };
        const results = await Promise.all([
            http('login-verify', { body: loginBody, status: [200, 400] }),
            http('login-verify', { body: loginBody, status: [200, 400] }),
        ]);
        assert.deepEqual(results.map(result => result.status).sort(), [200, 400]);
        loginA = results.find(result => result.status === 200);
        loginB = await login(keyB);
        assert.deepEqual(loginA.json.account, inviteA.account);
        assert.deepEqual(loginB.json.account, inviteB.account);
        const token = loginA.cookie.slice(config.cookieName.length + 1);
        const { rows } = await db.query('SELECT token_hash FROM t08_private.sessions WHERE account_id = $1', [inviteA.account.id]);
        assert.ok(rows.length === 1 && rows[0].token_hash === tokenHash(token), 'only the session hash is stored');
    });

    await t.test('material ownership, ignored account hints, and passkey ownership', async () => {
        const a = { cookie: loginA.cookie };
        const b = { cookie: loginB.cookie };
        const { json: { materials: listA } } = await http('materials&accountId=' + inviteB.account.id, a);
        const { json: { materials: listB } } = await http('materials&accountId=' + inviteA.account.id, b);
        assert.equal(listA.length, 3);
        assert.equal(listB.length, 3);
        assert.notDeepEqual(listA, listB);
        await http('material&id=' + listB[0].id + '&accountId=' + inviteB.account.id, { ...a, status: 404 });
        await http('material&id=' + listA[0].id + '&accountId=' + inviteA.account.id, { ...b, status: 404 });
        assert.deepEqual((await http('material&id=' + listA[0].id, a)).json.material, listA[0]);
        assert.deepEqual((await http('material&id=' + listB[0].id, b)).json.material, listB[0]);
        assert.deepEqual((await http('materials', a)).json.materials, listA);
        assert.deepEqual((await http('materials', b)).json.materials, listB);
        await http('delete-passkey', { ...b, body: { id: keyA.id }, status: 404 });
        await http('delete-passkey', { ...a, body: { id: keyB.id }, status: 404 });
    });

    await t.test('additional enrollment is session-bound; deletion preserves access and revokes affected sessions', async () => {
        const flow = await beginRegistration('독립 장치', undefined, loginA.cookie);
        assert.equal(flow.options.excludeCredentials[0].id, keyA.id);
        const registration = { flowId: flow.flowId, response: spareA.register(flow.options, origin) };
        await http('register-verify', { body: registration, cookie: loginB.cookie, status: 400 });
        await http('register-verify', { body: registration, cookie: loginA.cookie });
        assert.equal((await http('passkeys', { cookie: loginA.cookie })).json.passkeys.length, 2);
        const savedBySpare = await login(spareA);
        const otherSessionByA = await login(keyA);
        const results = await Promise.all([
            http('delete-passkey', { cookie: loginA.cookie, body: { id: keyA.id }, status: [200, 409] }),
            http('delete-passkey', { cookie: savedBySpare.cookie, body: { id: spareA.id }, status: [200, 409] }),
        ]);
        assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
        const removedFirst = results[0].status === 200;
        const removed = removedFirst ? keyA : spareA;
        const retained = removedFirst ? spareA : keyA;
        const retainedSession = removedFirst ? savedBySpare : loginA;
        const removedSession = removedFirst ? loginA : savedBySpare;
        const expiredCookie = results[removedFirst ? 0 : 1].cookieHeader;
        assert.ok(expiredCookie.endsWith('; Max-Age=0'));
        await http('materials', { cookie: removedSession.cookie, status: 401 });
        if (removedFirst) await http('materials', { cookie: otherSessionByA.cookie, status: 401 });
        assert.equal((await http('passkeys', { cookie: retainedSession.cookie })).json.passkeys[0].id, retained.id);

        const { json: flow2 } = await http('login-options', { body: {} });
        await http('login-verify', {
            body: { flowId: flow2.flowId, response: removed.assert(flow2.options, origin) }, status: 401,
        });
        const again = await login(retained);
        await http('delete-passkey', { cookie: again.cookie, body: { id: retained.id }, status: 409 });

        const pending = await beginRegistration('로그아웃 검증용', undefined, again.cookie);
        await http('logout', { cookie: again.cookie, body: {} });
        await http('materials', { cookie: again.cookie, status: 401 });
        await http('register-verify', {
            cookie: again.cookie,
            body: { flowId: pending.flowId, response: makeAuthenticator().register(pending.options, origin) },
            status: 401,
        });
    });
});
