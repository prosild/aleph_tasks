import { readFile, realpath, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INVITE_SECONDS, randomToken, tokenHash } from '../server/config.mjs';
import { first, lockAccount } from '../server/database.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function hasText(value, maxLength) {
    return typeof value === 'string' && value.trim() && value.length <= maxLength && !value.includes('\0');
}

export function validateFixture(accounts) {
    if (!Array.isArray(accounts) || accounts.length !== 2) {
        throw new Error('Provide exactly two fictional accounts.');
    }

    const accountIds = new Set();
    const materialIds = new Set();
    for (const account of accounts) {
        if (typeof account?.id !== 'string' || !uuid.test(account.id) || accountIds.has(account.id) ||
            !hasText(account.displayName, 80) || !Array.isArray(account.materials) || account.materials.length < 3) {
            throw new Error('Provide unique account UUIDs, display names and at least three materials per account.');
        }
        accountIds.add(account.id);

        for (const material of account.materials) {
            if (typeof material?.id !== 'string' || !uuid.test(material.id) || materialIds.has(material.id) ||
                !hasText(material.title, 120) || !hasText(material.body, 4096)) {
                throw new Error('Provide a unique material UUID, title and body for every material.');
            }
            materialIds.add(material.id);
        }
    }
    return accounts;
}

async function externalPath(path, rootUrl, { existing } = {}) {
    const message = 'Set an absolute path outside the required workspace.';
    if (!isAbsolute(path)) throw new Error(message);
    const project = await realpath(fileURLToPath(rootUrl));
    const destination = existing ? await realpath(path) : join(await realpath(dirname(path)), basename(path));
    const fromProject = relative(project, destination);
    if (!(isAbsolute(fromProject) || /^\.\.(?:[\\/]|$)/.test(fromProject))) throw new Error(message);
    return destination;
}

export async function loadOperatorFixture(path) {
    const source = await externalPath(path, new URL('../../', import.meta.url), { existing: true });
    return validateFixture(JSON.parse(await readFile(source, 'utf8')));
}

export async function provisionFixtures(db, origin, fixtures) {
    return db.transaction(async tx => {
        for (const id of fixtures.map(account => account.id).sort()) {
            await lockAccount(tx, id);
        }
        const invites = [];
        for (const { id, displayName, materials } of fixtures) {
            await tx.query(
                'INSERT INTO t08_private.accounts (id, display_name) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING',
                [id, displayName]);
            for (const material of materials) {
                const inserted = await first(tx,
                    `INSERT INTO t08_private.materials (id, account_id, title, body)
                     VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING RETURNING id`,
                    [material.id, id, material.title, material.body]);
                if (!inserted) {
                    const owner = await first(tx, 'SELECT account_id FROM t08_private.materials WHERE id = $1', [material.id]);
                    if (owner?.account_id !== id) throw new Error('A material ID belongs to a different account.');
                }
            }

            if (await first(tx, 'SELECT id FROM t08_private.passkeys WHERE account_id = $1 LIMIT 1', [id])) continue;
            const token = randomToken();
            await tx.query(
                `INSERT INTO t08_private.invites (token_hash, account_id, expires_at)
                 VALUES ($1, $2, clock_timestamp() + $3 * interval '1 second')
                 ON CONFLICT (account_id) DO UPDATE
                 SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at`,
                [tokenHash(token), id, INVITE_SECONDS]);
            const saved = await first(tx, 'SELECT display_name FROM t08_private.accounts WHERE id = $1', [id]);
            invites.push({ account: { id, displayName: saved.display_name }, url: origin + '/private/#enroll=' + token });
        }
        return invites;
    });
}

export async function writeInviteFile(path, invites) {
    const destination = await externalPath(path, new URL('../', import.meta.url));
    await writeFile(destination, JSON.stringify(invites, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
}
