# 안심핑 v6.4 (2026-12-05) — 1:1 오류 문의 · 통합 문의 관리자

정적 자원 `?v=86` · 서비스 워커 캐시 `ansim-v64-1` · 빌드 `v6.4`
새 SQL: `supabase/support_admin.sql` (관리자 목록·답변)
공용(작심삼공일): `jaksim301/supabase/support_1to1.sql` — `public.support_ticket`, `support_submit`, `support_my_list`, `support_ticket_get`, `support_purge`

## 1. 처리방침 정리 (`privacy.html`)

| 항목 | 전 | 후 |
|---|---|---|
| 사업자등록번호 | 「확인 중 (사업자등록증 확인 뒤 표시)」 | 행 제거 |
| 사업장 주소 | 「인천광역시 연수구 (상세 주소 확인 중)」 | 행 제거 |
| 문의처 | '사업자 정보' 표 | '운영자 정보' 표 — 서비스·운영자·이메일·개인정보 보호책임자·데이터 저장 위치(서울) |
| 연락 방법 | 메일 | 메일 + 앱 [⚙️ 설정 → 🛠️ 1:1 오류 문의] 안내 |
| 수집·보관 | — | 문의 정보(제목·내용·사진·기기 요약)와 **30일 자동 삭제** 명시 |

서울 리전(`ap-northeast-2`) 표기는 그대로 유지.

## 2. 앱 1:1 오류 문의 (`app.js`, `style.css`)

- 여는 곳: 설정 → [🛠️ 1:1 오류 문의 (사진 첨부)], 첫 화면 푸터, 도움말(`help.html`)의 `./?support=1`
- 분류: 화면 오류 · 알림 · 기록·동기화 · 기타 → 서버 값 `screen` · `notify` · `other` · `other`
  (작심삼공일과 같은 서버 함수를 쓰므로 서버 분류 다섯 개 밖의 값은 `other`로 저장됩니다)
- 제목 2~80자, 내용 5~2000자 · 글자 수 표시
- 사진 최대 2장 — canvas로 **가로 최대 1000px · JPEG 0.72**에서 시작해 40만 자(약 300KB)를 넘으면 900·800·700·600·500px로 한 단계씩 줄입니다. (서버 상한: 장당 42만 자·전체 82만 자)
- 자동 첨부: 앱 버전(`ver`), 역할(`role`), 테마(`theme`), 글씨 단계(`fs`), 화면 크기(`px`), 언어(`lang`), 브라우저 요약(`ua`)
- `lookup_hash`: 방이 있으면 `SHA-256('ansim-support-v1|' + 방 번호 + '|' + 내 열쇠)`, 없거나 체험 방이면 기기에 보관한 문의 코드(`SC…`)로 만든 SHA-256 → **내 기기·방에서만** 내 문의·답변 조회
- 보낸 뒤: 접수번호 안내(`AN-XXXXXXXX`) · [내 문의 · 답변] 새로고침
- 안내: 30일 자동 삭제, 민감정보(성함·주민번호·처방전) 가리기
- 보기 전용 링크로 들어온 사람도 문의 가능(읽기 전용 동작 목록에 추가)
- 다크 모드: 시트는 앱 규칙대로 흰 바탕을 유지하고, 안쪽 글자·칸을 라이트 색으로 고정(실측 대비 4.5:1 이상)
- CSP 변경 없음 — 기존 `connect-src`(Supabase)만 사용, 인라인 스크립트 없음

## 3. 관리자 화면 (`admin.html`, `admin.js`)

- https://angelsanho-cpu.github.io/ansim-ping/admin.html — `noindex, nofollow`, 자체 CSP
- 로그인: 입력한 비밀번호를 브라우저에서 SHA-256으로 바꿔 `support_admin_list` 호출 (평문·해시를 코드에 넣지 않음, 새로고침하면 다시 입력)
- 목록: 앱 필터(전체/안심핑/작심삼공일) · 상태 필터(미답변/답변완료/전체) · 최신 100건
- 카드: 접수번호·앱·상태·시각, 제목·본문(더 보기), 첨부 사진 썸네일 → 크게 보기, 기기·버전 메타(버전·역할·테마·화면·글씨단계·언어·보관기한·브라우저·방), 답변 입력·저장, 종료/다시 열기
- 답변은 앱의 [내 문의]에 그대로 보입니다.
- [🔑 비밀번호 바꾸기] — 새 비밀번호의 해시로 `support_admin_cfg`를 갱신하는 SQL을 만들어 줍니다(Supabase SQL Editor에서 실행).

## 4. 서버 (`supabase/support_admin.sql`)

- `public.support_admin_cfg(k, v)` — `k='admin_hash'`, SHA-256 hex. RLS + 권한 회수(직접 접근 차단)
- `public.support__admin_ok(hash)` — 내부 확인용, 실행 권한 회수
- `public.support_admin_list(p_admin_hash, p_app, p_status)` — 비밀번호 불일치 시 `42501`, 최신 100건 · 사진은 최신 것부터 합계 8MB까지만 담고 나머지는 `photosHidden`(글·기기 정보는 그대로)로 응답 크기 보호
- `public.support_admin_reply(p_admin_hash, p_no, p_reply, p_status)` — `no` 기준 답변·상태 저장(2000자), 없으면 `false`
- 접수·내 문의·1건 조회·30일 정리는 작심삼공일의 기존 함수를 그대로 사용(덮어쓰지 않음)

## 5. 검증

| 검사 | 결과 |
|---|---|
| `tests/security/static_check.py` (자체 보안 점검) | 실패 0 · 주의 0 |
| `tests/v63/verify_v63.py` (문서↔코드) | 66/66 |
| `tests/v63/functional_v63.py` | 23/23 |
| `tests/v63/audit_v63.py` (3모드×2테마×2폭 접근성) | 전 항목 통과 |
| `tests/support/support_v1.py` (신규, 62항목) | 62/62 |
| 실서버(Supabase) 확인 | 틀린 비밀번호 401/42501 · 올바른 비밀번호 200 · 접수→내 문의→관리자 목록→답변 저장 정상(점검 후 시험 문의 삭제, 표 0건) |

스크린샷: `/workspace/reports/support-v1/`
