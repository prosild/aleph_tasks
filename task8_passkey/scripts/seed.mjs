import { realpath, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INVITE_SECONDS, randomToken, tokenHash } from '../server/config.mjs';
import { first, lockAccount } from '../server/database.mjs';

const fixtures = [
    {
        id: 'c856a899-401e-4e03-91c3-3dad501c2eb0',
        displayName: '가상 계정 A',
        materials: [
            ['79b4dbcb-2ac8-4033-86f3-c175d4a2bc1b', '프로젝트 메모', '별빛 도서관의 가상 도서 대출 현황을 보여 주는 화면을 만든다.'],
            ['c0ca44d5-3b99-4ac2-80f5-a65e56bc0c73', '지원 계획', '가상의 은하도서관 데이터 인턴 모의 지원서를 작성한다.'],
            ['e58ba7c3-b7d2-443b-a168-f967d5810999', '개인 회고', '다음 가상 실습에서는 도서 분류 규칙을 시작 전에 정리한다.'],
        ],
    },
    {
        id: '74cb050c-3724-47cf-b67c-a59af3efc1fe',
        displayName: '가상 계정 B',
        materials: [
            ['a5cbe76e-26da-4600-9929-18d15369f0bf', '프로젝트 메모', '구름 온실의 가상 온도 기록을 시간대별로 비교한다.'],
            ['e404d42c-f416-4785-86ef-6f586016b2fb', '지원 계획', '가상의 초록연구소 환경 데이터 분석 과제에 모의 지원한다.'],
            ['f04e62b1-0293-4aab-b4dc-a6063ca6b2d4', '개인 회고', '다음 가상 실습에서는 누락된 센서 값을 표시할 기준을 먼저 삼는다.'],
        ],
    },
];

export async function seedFixtures(db, origin) {
    return db.transaction(async tx => {
        const invites = [];
        for (const { id, displayName, materials } of fixtures) {
            await lockAccount(tx, id);
            await tx.query(
                'INSERT INTO t08_private.accounts (id, display_name) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING',
                [id, displayName]);
            for (const [materialId, title, body] of materials) {
                await tx.query(
                    `INSERT INTO t08_private.materials (id, account_id, title, body)
                     VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING`,
                    [materialId, id, title, body]);
            }

            if (await first(tx, 'SELECT id FROM t08_private.passkeys WHERE account_id = $1 LIMIT 1', [id])) continue;
            const token = randomToken();
            await tx.query(
                `INSERT INTO t08_private.invites (token_hash, account_id, expires_at)
                 VALUES ($1, $2, clock_timestamp() + $3 * interval '1 second')
                 ON CONFLICT (account_id) DO UPDATE
                 SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at`,
                [tokenHash(token), id, INVITE_SECONDS]);
            invites.push({ account: { id, displayName }, url: origin + '/private/#enroll=' + token });
        }
        return invites;
    });
}

export async function writeInviteFile(path, invites) {
    const message = 'Set an absolute invite file path outside the app directory.';
    if (!isAbsolute(path)) throw new Error(message);
    const project = await realpath(fileURLToPath(new URL('../', import.meta.url)));
    const destination = join(await realpath(dirname(path)), basename(path));
    const fromProject = relative(project, destination);
    if (!(isAbsolute(fromProject) || /^\.\.(?:[\\/]|$)/.test(fromProject))) throw new Error(message);
    await writeFile(destination, JSON.stringify(invites, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
}
