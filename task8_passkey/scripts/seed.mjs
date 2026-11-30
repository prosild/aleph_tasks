import { provisionFixtures } from './provision-data.mjs';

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

export function seedFixtures(db, origin) {
    return provisionFixtures(db, origin, fixtures.map(({ materials, ...account }) => ({
        ...account,
        materials: materials.map(([id, title, body]) => ({ id, title, body })),
    })));
}
