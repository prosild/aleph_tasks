import { appConfig } from '../server/config.mjs';
import { postgresDatabase, postgresPool } from '../server/database.mjs';
import { seedFixtures, writeInviteFile } from './seed.mjs';

const destination = process.env.T08_INVITES_FILE;
if (!destination) {
    console.error('Set T08_INVITES_FILE to a new absolute file path outside the app.');
    process.exit(1);
}

let pool;
try {
    const config = appConfig(process.env.T08_ORIGIN, process.env.T08_RP_ID);
    pool = postgresPool(process.env.T08_ADMIN_DATABASE_URL);
    const invites = await seedFixtures(postgresDatabase(pool), config.origin);
    await writeInviteFile(destination, invites);
    console.log('T08 가상 계정의 등록 링크 파일을 생성했습니다. 발급 건수 ' + invites.length);
} catch (error) {
    console.error('T08 가상 계정 준비에 실패했습니다. DB 설정과 출력 경로를 확인하세요.', error.code ?? '');
    process.exitCode = 1;
} finally {
    await pool?.end();
}
