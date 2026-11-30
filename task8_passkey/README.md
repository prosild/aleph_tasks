# T08 패스키 인증

공개 소개 페이지에 본인만 열람할 수 있는 자료 영역을 추가했다. 비공개 자료는 패스키 인증을 마친 세션의 계정에만 응답한다.

| 경로 | 역할 |
| --- | --- |
| `index.html`, `private/index.html`, `assets/` | 공개 소개, 비공개 진입·관리 화면, 브라우저 WebAuthn 호출 |
| `api/t08.js`, `server/http.mjs` | API 진입, 요청 검증, 세션 쿠키 |
| `server/credentials.mjs`, `server/materials.mjs` | 패스키 등록·로그인·로그아웃·삭제, 세션 계정에 속한 자료 조회 |
| `db/`, `scripts/` | PostgreSQL 스키마·역할, 로컬 실행, 빌드, 운영 계정 발급 |

## 로컬 실행

Node.js 24에서 이 폴더를 기준으로 실행한다.

```sh
npm ci
npm test
npm run dev
```

`http://localhost:4178`에서 공개 소개와 비공개 영역을 연다. 개발 서버는 루프백에 바인드하고 PGlite 메모리 DB를 사용한다. 실행할 때마다 가상 계정과 자료를 새로 준비한다. 포트는 `T08_PORT`로 바꿀 수 있다. 첫 등록이 필요하면 `T08_DEV_INVITES_FILE`에 앱 폴더 밖의 새 절대 파일 경로를 지정하고 시작한다. 발급한 링크는 그 파일에 저장되며 화면 녹화·저장소·로그에서 제외한다.

별도 셸에서 `npm run build`를 실행하면 공개 HTML과 브라우저 자산이 `dist/`에 생성된다.

## 운영 준비

- T08 전용 PostgreSQL에 `db/schema.sql`, `db/runtime-role.sql`을 순서대로 적용하고 제한 역할의 인증 정보를 설정한다. Vercel 프로젝트는 이 폴더를 루트로 사용한다.
- API 설정은 `T08_ORIGIN`, `T08_RP_ID`, `T08_DATABASE_URL`이다. HTTPS Origin과 RP ID의 호스트가 같아야 하며, 연결 문자열에는 제한 역할을 사용한다.
- Supavisor에 연결할 때는 API 실행 환경과 운영자 로컬 셸의 `T08_DATABASE_CA`에 Supabase Root CA의 PEM 본문을 설정한다. 별도 CA가 필요 없는 환경에서는 생략할 수 있다. 두 연결 모두 서버 인증서와 연결 문자열의 호스트 이름을 확인한다.
- 운영 자료는 저장소 밖의 별도 UTF-8 JSON 파일로 준비한다. 서로 다른 가상 계정 두 개를 배열로 작성한다. 계정에는 `id`, `displayName`, `materials`를 넣고, 계정마다 가상 자료 세 개 이상을 `id`, `title`, `body`로 작성한다. 계정 ID끼리, 자료 ID끼리 고유한 소문자 UUID를 쓴다.
- 운영자 로컬 셸에서 `T08_ORIGIN`, `T08_RP_ID`, `T08_ADMIN_DATABASE_URL`, `T08_FIXTURE_FILE`, `T08_INVITES_FILE`을 설정하고 `npm run provision`을 실행한다. 입력·출력 파일은 저장소 밖의 절대 경로를 사용하고 출력 파일은 새 경로여야 한다. 이 명령은 기존 계정과 자료를 보존하며 패스키가 없는 가상 계정마다 30분 유효한 초대 링크를 파일에 쓴다. 첫 등록을 마친 뒤 로그인한다.
