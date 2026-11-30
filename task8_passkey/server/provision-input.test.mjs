import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { loadOperatorFixture, provisionFixtures, validateFixture } from '../scripts/provision-data.mjs';

function account(displayName) {
    return {
        id: randomUUID(),
        displayName,
        materials: Array.from({ length: 3 }, () => ({
            id: randomUUID(), title: '예시 자료', body: '발급 테스트를 위한 가상 본문',
        })),
    };
}

test('operator fixtures require a repository-external file and unique account and material IDs', async () => {
    await assert.rejects(loadOperatorFixture(fileURLToPath(import.meta.url)), /outside/);
    await assert.rejects(loadOperatorFixture('fixture.json'), /absolute/);

    const fixtures = [account('시험 등록 A'), account('시험 등록 B')];
    assert.equal(validateFixture(fixtures), fixtures);
    assert.throws(() => validateFixture(fixtures.slice(1)), /two/);
    assert.throws(() => validateFixture([fixtures[0], fixtures[0]]), /unique account/);
    assert.throws(() => validateFixture([fixtures[0], { ...fixtures[1], materials: [] }]), /three materials/);
    assert.throws(() => validateFixture([
        fixtures[0],
        { ...fixtures[1], materials: [fixtures[0].materials[0], ...fixtures[1].materials] },
    ]), /unique material/);
});

test('provisioning preserves existing account and material rows and rejects an ownership collision', async t => {
    const db = await PGlite.create();
    t.after(() => db.close());
    await db.exec(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
    const fixtures = [account('시험 등록 A'), account('시험 등록 B')];
    const origin = 'https://t08.example';
    const before = await provisionFixtures(db, origin, validateFixture(fixtures));
    assert.equal(before.length, 2);

    const rerun = structuredClone(fixtures);
    rerun[0].displayName = '덮어쓸 이름';
    rerun[0].materials[0].body = '덮어쓸 본문';
    const after = await provisionFixtures(db, origin, validateFixture(rerun));
    assert.equal(after[0].account.displayName, fixtures[0].displayName);
    assert.ok(before[0].url !== after[0].url, 'unregistered invite was rotated');
    const { rows } = await db.query('SELECT body FROM t08_private.materials WHERE id = $1',
        [fixtures[0].materials[0].id]);
    assert.equal(rows[0].body, fixtures[0].materials[0].body);

    const moved = structuredClone(fixtures);
    [moved[0].materials[0], moved[1].materials[0]] = [moved[1].materials[0], moved[0].materials[0]];
    const invitesBefore = await db.query('SELECT token_hash FROM t08_private.invites ORDER BY account_id');
    await assert.rejects(provisionFixtures(db, origin, validateFixture(moved)), /different account/);
    const invitesAfter = await db.query('SELECT token_hash FROM t08_private.invites ORDER BY account_id');
    assert.ok(invitesAfter.rows.every((row, i) => row.token_hash === invitesBefore.rows[i].token_hash),
        'failed provisioning preserves earlier invites');
});
