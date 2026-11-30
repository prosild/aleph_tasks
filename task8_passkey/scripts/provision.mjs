import { appConfig } from '../server/config.mjs';
import { postgresDatabase, postgresPool } from '../server/database.mjs';
import { loadOperatorFixture, provisionFixtures, writeInviteFile } from './provision-data.mjs';

const destination = process.env.T08_INVITES_FILE;
const source = process.env.T08_FIXTURE_FILE;
if (!source || !destination) {
    console.error('Set T08_FIXTURE_FILE to an absolute path outside the repository and T08_INVITES_FILE to a new absolute path outside the app.');
    process.exit(1);
}

let pool;
try {
    const config = appConfig(process.env.T08_ORIGIN, process.env.T08_RP_ID);
    const fixtures = await loadOperatorFixture(source);
    pool = postgresPool(process.env.T08_ADMIN_DATABASE_URL, process.env.T08_DATABASE_CA);
    const invites = await provisionFixtures(postgresDatabase(pool), config.origin, fixtures);
    await writeInviteFile(destination, invites);
    console.log('T08 가상 계정의 등록 링크 파일을 생성했습니다. 발급 건수 ' + invites.length);
} catch (error) {
    console.error('T08 가상 계정 준비에 실패했습니다. 자료 파일 형식, DB 설정과 출력 경로를 확인하세요.', error.code ?? '');
    process.exitCode = 1;
} finally {
    await pool?.end();
}
