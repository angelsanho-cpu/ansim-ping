# 안심핑 v7.0.9 — 실명·상호 익명화 (밍기적약사 기준)

2026-12-15 · 정적 자원 `v=121` · 캐시 `ansim-v709-1` · 빌드 `v7.0.9`

배포 화면과 문서에 남아 있던 **운영자 실명과 실제 약국 상호**를 활동명 기준의 비식별 표기로 바꿨습니다.
작심삼공일(`v3.9.9`)과 같은 기준입니다. 기능·기록·서버 스키마·알림은 **바뀌지 않습니다.**
(이 문서에는 옛 표기를 그대로 적지 않습니다 — 문서도 공개 저장소에 함께 배포되기 때문입니다.)

## ① 약국 이름 입력 예시 (화면)

| 자리 | 전 | 후 |
| --- | --- | --- |
| `app.js` `?mode=pharmacy` 약국 발급 도우미 `#phgName` | 옛 상호 | `예: 밍기적약국` |
| `app.js` 설정 `💊 우리 약국` → 약국 이름 `#phName` | 옛 상호 | `예: 밍기적약국` |
| `print-kit.html` 약국 인쇄 키트 `#nm` | 옛 상호 | `예: 밍기적약국` |
| `app.js` 설정 `💊 우리 약국` → 주소 `#phAddr` | 옛 지역(인천 연수구 ○○동) | `예: 서울 마포구 ○○동 …` |

- 입력 예시(placeholder)일 뿐이라 **이미 저장된 방의 약국 이름·전화·주소는 그대로**입니다.
- 약국이 만든 방의 안내 띠·꼬리말은 예전처럼 **입력한 약국 이름**을 그립니다(하드코딩 없음 — `pharmOrigin`·`pharmFoot`).

## ② 처리방침 운영자 정보 (`privacy.html`)

| 행 | 전 | 후 |
| --- | --- | --- |
| 운영자 | 옛 실명 `(약사)` | `밍기적약사 (운영자)` |
| 개인정보 보호책임자 | 옛 실명 `(운영자 겸임)` | `밍기적약사 (운영자 겸임)` |
| 이메일 | `angelsanho@gmail.com` | 그대로 (문의 창구 유지) |

- ⑦ 안전성 확보 조치 이력에 `v7.0.9 (2026-12-15)` 한 줄 추가 — **모으는 정보·보관 기간·저장 위치는 그대로**임을 밝힘.
- 시행일은 `2026-12-11` 그대로(내용 실질 변경 없음), 판 표기만 `v7.0.9`로.

## ③ 문서·테스트

- `docs/V706_CHANGES.md`: `산호님이 admin.html 에서 승인` → `운영자가 admin.html 에서 승인`
- 테스트 픽스처·샘플 CSV의 약국 이름을 `밍기적약국`으로 (`tests/v704`, `tests/v63/functional_v63`, `tests/ui/test_v6`, `tests/ui/live_v6`, `tests/v693/make_samples`·`samples/hira-variant.csv`)
- 버전 고정 단언 갱신: `tests/v63/verify_v63`(빌드·자산·캐시), `tests/v708`(빌드·자산·캐시)
- 추적 중이던 옛 `tests/v63/__pycache__/*.pyc`(문자열이 바이너리에 남아 있던 파일) 삭제

## ④ 새 점검 — `tests/v709/test_v709.py` (42)

- 저장소 전체(배포·문서·테스트, 40+ 파일)에서 **옛 실명 0건 · 옛 상호 0건**
- 약국 화면·설정·인쇄 키트 placeholder가 `예: 밍기적약국`, 주소 예시에 `송도·연수구` 없음
- 처리방침 화면 표: 운영자·개인정보 보호책임자·이메일 행 값, 빈 칸 0, 390px 넘침 0
- 약국이 만든 방 안내 띠에 **입력한 약국 이름**이 그려지는지
- 버전 정합: `BUILD v7.0.9` · `CACHE ansim-v709-1` · `index.html`/`print-kit.html`/`sw.js` 자산 `v=121` · README 표기
- 전 화면 JS 오류 0

## ⑤ 검증

- `tests/v709` **42/42** · `tests/v708` 93/93 · `tests/v707` 50/50 · `tests/v706` 65/65 · `tests/v706/test_admin_reviews` 22/22 · `tests/v705` 94/94 · `tests/v704` 50/50 · `tests/v63/functional_v63` 23/23 · `tests/v63/verify_v63` 143/143 · `tests/v63/audit_v63` 전 항목 · `tests/ui/test_v6` 62/62 · `tests/security/static_check` 실패 0 · 주의 0
- 라이브 반영 확인(커밋 `368248f`, 2026-12-15 17:40 KST): 첫 화면 `안심핑 v7.0.9 · 2026-12-15`, `?mode=pharmacy`·인쇄 키트 placeholder `예: 밍기적약국`, `privacy.html` 운영자 `밍기적약사 (운영자)`, `sw.js` `ansim-v709-1` 서빙
- 라이브 전 파일(index·app.js·sw.js·help·privacy·print-kit·preview·invite·admin·manifest·sitemap)에서 **옛 실명·옛 상호 0건**(저장소 전수 검사와 같은 기준)
- GitHub Actions: `security`(static: 자체 보안 점검 + `node --check`) success · `pages build and deployment` success · 배포 후 `workflow_run` ZAP 점검 success

## 남은 것 (사용자 몫)

- 저장소 밖(스토어 등록 정보·외부 게시물)의 같은 표기는 이번 범위 밖입니다.
- **과거 커밋 이력**에는 옛 표기가 남아 있습니다(이번 작업은 현재 파일·라이브 기준). 이력까지 지우려면 별도 정리(force push)가 필요해 손대지 않았습니다.
- 문의 이메일 주소(`angelsanho@gmail.com`)는 브리프대로 유지했습니다.
